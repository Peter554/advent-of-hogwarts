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
 * The whole text goes to the model in a single request, so it must fit the
 * model's per-request character limit (100,000 for eleven_v4_turbo). Inline audio
 * tags such as "[whispers]" are passed through to the model.
 */
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { mkdirSync } from "node:fs";
import { dirname, extname } from "node:path";

const DEFAULT_MODEL = "eleven_v4";

/** Per-request timeout; the SDK default of 240s is too short for long stories. */
const REQUEST_TIMEOUT_SECONDS = 600;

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

export type NarrateOptions = ClientOptions & {
  model?: string;
  voiceSettings?: VoiceSettings;
  /** Makes output more repeatable. */
  seed?: number;
  /** Up to 3, applied in order. */
  pronunciationDictionaries?: PronunciationDictionary[];
  /**
   * IDs of earlier narrations to continue from, oldest first, so the voice and
   * delivery carry on from them. Only the last 3 are used.
   */
  previousRequestIds?: string[];
};

export type NarrationResult = {
  /** 16-bit little-endian mono PCM, with no header. */
  pcm: Buffer;
  /** Samples per second of `pcm`. */
  sampleRate: number;
  /** ElevenLabs' ID for this request; pass it as `previousRequestIds` later. */
  requestId?: string;
};

/**
 * Turn a Markdown story into text for `narrate`:
 * - starts with the `title` from the frontmatter, then a `[long pause]`,
 * - drops the rest of the YAML frontmatter,
 * - turns `---` scene breaks into `[long pause]`,
 * - turns headings into `[long pause] Heading [long pause]`.
 *
 * Everything else, including italics, is left as it is. Text without
 * frontmatter or a title is handled too; it just gets no title at the start.
 * Throws if the frontmatter isn't valid YAML.
 */
export function prepareText(markdown: string): string {
  const text = markdown.replace(/\r\n/g, "\n");
  const match = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const data = match
    ? (Bun.YAML.parse(match[1]!) as { title?: unknown })
    : null;
  const title = typeof data?.title === "string" ? data.title.trim() : "";

  const body = (match ? text.slice(match[0].length) : text)
    .replace(/^---[ \t]*$/gm, "[long pause]")
    .replace(
      /^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/gm,
      "[long pause] $1 [long pause]",
    )
    .trim();

  return title ? `${title}\n\n[long pause]\n\n${body}`.trim() : body;
}

/** Narrate text to raw PCM audio with a single request. */
export async function narrate(
  text: string,
  voiceId: string,
  {
    model = DEFAULT_MODEL,
    voiceSettings,
    seed,
    pronunciationDictionaries,
    previousRequestIds,
    ...clientOptions
  }: NarrateOptions = {},
): Promise<NarrationResult> {
  if (!text.trim()) throw new Error("No text to narrate.");
  const { data: audio, rawResponse } = await createClient(clientOptions)
    .textToSpeech.convert(voiceId, {
      text,
      modelId: model,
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
    })
    .withRawResponse();
  return {
    pcm: Buffer.from(await new Response(audio).arrayBuffer()),
    sampleRate: SAMPLE_RATE,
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
  return new ElevenLabsClient({
    apiKey,
    maxRetries: 1,
    timeoutInSeconds: REQUEST_TIMEOUT_SECONDS,
  });
}
