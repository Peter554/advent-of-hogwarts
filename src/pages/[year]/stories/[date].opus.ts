import type { APIRoute } from "astro";
import { readFile } from "node:fs/promises";

import utils from "../../../utils";

const CONTENT_TYPE = "audio/ogg; codecs=opus";

/**
 * Serves each story's narration. Built only for unlocked stories that have
 * audio, so a locked story's file never reaches the deployed site.
 */
export const getStaticPaths = async () => {
  const stories = await utils.getStories();
  return stories
    .filter((story) => !story.data.locked && utils.hasAudio(story.data.date))
    .map((story) => ({
      params: { year: story.data.year, date: story.data.date },
    }));
};

export const GET: APIRoute = async ({ params, request }) => {
  const audio = await readFile(utils.getAudioFile(params.date!));
  const headers = {
    "Content-Type": CONTENT_TYPE,
    "Accept-Ranges": "bytes",
  };

  // In the built site the file is static and the host handles range requests.
  // The dev server doesn't, and without them browsers can't work out an Ogg
  // file's length, so answer them here.
  const range = import.meta.env.DEV
    ? request.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/)
    : null;
  if (range && (range[1] || range[2])) {
    const total = audio.length;
    const start = range[1]
      ? Number(range[1])
      : Math.max(0, total - Number(range[2]));
    const end =
      range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (start > end || start >= total) {
      return new Response(null, {
        status: 416,
        headers: { ...headers, "Content-Range": `bytes */${total}` },
      });
    }
    return new Response(audio.subarray(start, end + 1), {
      status: 206,
      headers: {
        ...headers,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(end - start + 1),
      },
    });
  }

  return new Response(audio, {
    headers: { ...headers, "Content-Length": String(audio.length) },
  });
};
