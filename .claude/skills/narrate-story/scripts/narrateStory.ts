/**
 * Narrate a story to an audio file with ElevenLabs.
 *
 *   bun .claude/skills/narrate-story/scripts/narrateStory.ts 2026-12-01
 *   bun .claude/skills/narrate-story/scripts/narrateStory.ts src/data/stories/2026/2026-12-01.md --out tmp/test.opus
 *   bun .claude/skills/narrate-story/scripts/narrateStory.ts 2026-12-01 --print-text   # show the text; no API call
 *
 * Run it from the repo root. Needs ELEVENLABS_API_KEY (Bun loads it from .env) and `ffmpeg` on the PATH.
 * Output defaults to src/audio/<year>/<date>.opus.
 */
import { Glob } from "bun";
import { basename } from "node:path";
import { narrate, saveNarration } from "../../../../audioGen";

/** The "Pete" voice. */
const VOICE_ID = "JxfIwLoB9XIpma75AsNm";

/**
 * Text to send to the model: the title, a pause, then the story. Scene breaks
 * (`---`) become long pauses. The story's Markdown is otherwise left alone,
 * which the model reads fine.
 */
export function narrationText(markdown: string): string {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) throw new Error("Story has no frontmatter.");
  const [, frontmatter, body] = match;
  const title = frontmatter!.match(/^title:\s*"(.*)"\s*$/m)?.[1];
  if (!title) throw new Error("Story has no title in its frontmatter.");

  const story = body!.trim().replace(/^---$/gm, "[long pause]");
  return `${title}\n\n[pause]\n\n${story}`;
}

/** Resolve a date like 2026-12-01, or a path, to a story file. */
function findStory(arg: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(arg)) return arg;
  const [path] = new Glob(`src/data/stories/*/${arg}.md`).scanSync(".");
  if (!path) throw new Error(`No story found for ${arg}.`);
  return path;
}

if (import.meta.main) {
  const args = Bun.argv.slice(2);
  const flag = (name: string) => {
    const index = args.indexOf(name);
    if (index === -1) return undefined;
    return args.splice(index, 2)[1];
  };
  const printText = args.includes("--print-text");
  const out = flag("--out");
  const voice = flag("--voice") ?? VOICE_ID;
  const bitrate = flag("--bitrate");
  const target = args.find((arg) => !arg.startsWith("--"));
  if (!target) {
    console.error(
      "Usage: bun narrateStory.ts <date|path> [--out file] [--voice id] [--bitrate 24k] [--print-text]",
    );
    process.exit(1);
  }

  const storyPath = findStory(target);
  const text = narrationText(await Bun.file(storyPath).text());

  if (printText) {
    console.log(text);
    console.error(`\n${text.length} characters`);
    process.exit(0);
  }

  const name = basename(storyPath, ".md");
  const outputPath = out ?? `src/audio/${name.slice(0, 4)}/${name}.opus`;
  console.log(`Narrating ${storyPath} (${text.length} characters)…`);
  const started = Date.now();
  const narration = await narrate(text, voice);
  await saveNarration(narration, outputPath, { bitrate });
  const seconds = narration.pcm.length / 2 / narration.sampleRate;
  console.log(
    `Wrote ${outputPath}: ${(seconds / 60).toFixed(1)} min of audio in ${((Date.now() - started) / 1000).toFixed(0)}s`,
  );
}
