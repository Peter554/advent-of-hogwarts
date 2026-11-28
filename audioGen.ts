/**
 * Generate narrated speech with the ElevenLabs API.
 *
 *   import { getVoices, getModels, narrate } from "./audioGen";
 *
 *   const voices = await getVoices({ search: "british narrator" });
 *   const narration = await narrate(text, voices[0].voiceId);
 *   await saveNarration(narration, "out/story.opus");
 *
 * Needs ELEVENLABS_API_KEY in the environment unless `apiKey` is passed.
 * `narrate` returns raw PCM; `saveNarration` encodes it to a file and needs
 * `ffmpeg` on the PATH.
 *
 * Input is plain text with paragraphs separated by a blank line. Inline audio
 * tags such as "[whispers]" are passed through to the model.
 */
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { mkdirSync } from "node:fs";
import { dirname, extname } from "node:path";

const MODEL = "eleven_v4";

/** Characters per request; keep under the model's per-request limit. */
const DEFAULT_MAX_CHARS = 3000;

/** Raw 16-bit little-endian mono PCM, which concatenates cleanly. */
const SAMPLE_RATE = 24000;

export type ClientOptions = {
  /** Defaults to the ELEVENLABS_API_KEY environment variable. */
  apiKey?: string;
};

export type Voice = {
  voiceId: string;
  name: string;
  description?: string;
  /** Tags such as accent, age, gender, use case. */
  labels: Record<string, string>;
  /** URL of a short sample. */
  previewUrl?: string;
};

/** Voices available to the API key, optionally filtered by a search term. */
export async function getVoices({
  search,
  ...clientOptions
}: ClientOptions & { search?: string } = {}): Promise<Voice[]> {
  const client = createClient(clientOptions);
  const voices: Voice[] = [];
  let nextPageToken: string | undefined;
  do {
    const page = await client.voices.search({
      pageSize: 100,
      search,
      nextPageToken,
    });
    for (const voice of page.voices) {
      voices.push({
        voiceId: voice.voiceId,
        name: voice.name ?? voice.voiceId,
        description: voice.description ?? undefined,
        labels: voice.labels ?? {},
        previewUrl: voice.previewUrl ?? undefined,
      });
    }
    nextPageToken = page.hasMore ? page.nextPageToken : undefined;
  } while (nextPageToken);
  return voices;
}

/** IDs of the text-to-speech models the API key can use, sorted. */
export async function getModels(
  options: ClientOptions = {},
): Promise<string[]> {
  const models = await createClient(options).models.list();
  return models
    .filter((model) => model.canDoTextToSpeech !== false)
    .map((model) => model.modelId)
    .sort();
}

export type VoiceSettings = {
  /** 0–1. Higher is steadier; lower is more expressive. */
  stability?: number;
  /** 0–1. How closely to match the original voice. */
  similarityBoost?: number;
  /** 0–1. Exaggerates the voice's style. */
  style?: number;
  /** Speaking rate; 1 is normal. */
  speed?: number;
};

export type PronunciationDictionary = {
  /** From the ElevenLabs dashboard or API. */
  id: string;
  /** Omit to use the latest version. */
  versionId?: string;
};

type SpeechOptions = ClientOptions & {
  voiceSettings?: VoiceSettings;
  /** Makes output more repeatable. */
  seed?: number;
  /** Up to 3, applied in order. */
  pronunciationDictionaries?: PronunciationDictionary[];
};

export type ChunkOptions = {
  /** Defaults to DEFAULT_MAX_CHARS. */
  maxChars?: number;
  /** Silence between chunks, in ms. Defaults to 600. */
  pauseMs?: number;
};

export type NarrateOptions = SpeechOptions & ChunkOptions;

export type NarrationResult = {
  /** 16-bit little-endian mono PCM, with no header. */
  pcm: Buffer;
  /** Samples per second of `pcm`. */
  sampleRate: number;
};

/**
 * Narrate text of any length to raw PCM audio. Splits it into chunks of
 * whole paragraphs, generates them in order (each conditioned on the ones
 * around it for smooth joins), and adds a pause between chunks.
 */
export async function narrate(
  text: string,
  voiceId: string,
  {
    maxChars = DEFAULT_MAX_CHARS,
    pauseMs = 600,
    ...speechOptions
  }: NarrateOptions = {},
): Promise<NarrationResult> {
  const chunks = splitText(text, maxChars);
  const pause = Buffer.alloc(Math.round((SAMPLE_RATE * pauseMs) / 1000) * 2);

  const parts: Buffer[] = [];
  const requestIds: string[] = [];
  for (const [index, chunk] of chunks.entries()) {
    const clip = await generateSpeech(chunk, voiceId, {
      ...speechOptions,
      previousRequestIds: requestIds,
      nextText: chunks[index + 1],
    });
    if (clip.requestId) requestIds.push(clip.requestId);
    if (index > 0) parts.push(pause);
    parts.push(clip.pcm);
  }

  return { pcm: Buffer.concat(parts), sampleRate: SAMPLE_RATE };
}

/**
 * Group paragraphs (separated by blank lines) into chunks of at most
 * `maxChars`. Throws if a single paragraph is longer than that.
 */
function splitText(
  text: string,
  maxChars: number = DEFAULT_MAX_CHARS,
): string[] {
  const paragraphs = text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  if (paragraphs.length === 0) throw new Error("No text to narrate.");

  const chunks: string[] = [];
  let current = "";
  for (const paragraph of paragraphs) {
    if (paragraph.length > maxChars) {
      throw new Error(
        `Paragraph of ${paragraph.length} characters exceeds maxChars (${maxChars}): "${paragraph.slice(0, 60)}…"`,
      );
    }
    const joined = current ? `${current}\n\n${paragraph}` : paragraph;
    if (joined.length <= maxChars) {
      current = joined;
    } else {
      chunks.push(current);
      current = paragraph;
    }
  }
  chunks.push(current);
  return chunks;
}

type GenerateSpeechOptions = SpeechOptions & {
  /** IDs of earlier requests to continue from, oldest first (max 3). */
  previousRequestIds?: string[];
  /** Text that follows, so the intonation leads into it. */
  nextText?: string;
};

type SpeechClip = {
  /** 16-bit little-endian mono PCM at SAMPLE_RATE. */
  pcm: Buffer;
  requestId?: string;
};

/** Generate speech for text that fits in a single request. */
async function generateSpeech(
  text: string,
  voiceId: string,
  {
    voiceSettings,
    seed,
    pronunciationDictionaries,
    previousRequestIds,
    nextText,
    ...clientOptions
  }: GenerateSpeechOptions = {},
): Promise<SpeechClip> {
  const { data, rawResponse } = await createClient(clientOptions)
    .textToSpeech.convert(voiceId, {
      text,
      modelId: MODEL,
      outputFormat: `pcm_${SAMPLE_RATE}`,
      voiceSettings,
      seed,
      pronunciationDictionaryLocators: pronunciationDictionaries?.map(
        ({ id, versionId }) => ({
          pronunciationDictionaryId: id,
          versionId,
        }),
      ),
      previousRequestIds: previousRequestIds?.slice(-3),
      nextText,
    })
    .withRawResponse();
  return {
    pcm: Buffer.from(await new Response(data).arrayBuffer()),
    requestId: rawResponse.headers.get("request-id") ?? undefined,
  };
}

export type SaveOptions = {
  /** e.g. "24k". Defaults to 24k for Opus and 32k for MP3. */
  bitrate?: string;
};

/**
 * Encode a narration to an audio file with ffmpeg. The format comes from the
 * extension: .opus or .mp3. Creates parent directories.
 */
export async function saveNarration(
  { pcm, sampleRate }: NarrationResult,
  outputPath: string,
  { bitrate }: SaveOptions = {},
): Promise<void> {
  const extension = extname(outputPath).toLowerCase();
  const codec = {
    ".opus": [
      "-c:a",
      "libopus",
      "-b:a",
      bitrate ?? "24k",
      "-application",
      "voip",
    ],
    ".mp3": ["-c:a", "libmp3lame", "-b:a", bitrate ?? "32k"],
  }[extension];
  if (!codec) {
    throw new Error(`Unsupported output "${outputPath}"; use .opus or .mp3.`);
  }

  mkdirSync(dirname(outputPath), { recursive: true });
  const ffmpeg = Bun.spawn(
    [
      "ffmpeg",
      "-y",
      "-loglevel",
      "error",
      ...["-f", "s16le", "-ar", String(sampleRate), "-ac", "1", "-i", "-"],
      ...codec,
      outputPath,
    ],
    { stdin: pcm, stdout: "ignore", stderr: "pipe" },
  );
  const [exitCode, stderr] = await Promise.all([
    ffmpeg.exited,
    new Response(ffmpeg.stderr).text(),
  ]);
  if (exitCode !== 0) {
    throw new Error(`ffmpeg failed (exit ${exitCode}): ${stderr.trim()}`);
  }
}

function createClient({
  apiKey = process.env.ELEVENLABS_API_KEY,
}: ClientOptions): ElevenLabsClient {
  if (!apiKey) {
    throw new Error("No API key: set ELEVENLABS_API_KEY or pass apiKey.");
  }
  return new ElevenLabsClient({ apiKey, maxRetries: 0 });
}
