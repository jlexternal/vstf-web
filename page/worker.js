// Does all the work of the page in the background, so that the page never freezes.
//
// In:  {type: "load"}, also to try again after a failure
//      {type: "read", id, text, width, mode}, which replaces any earlier one
//      {type: "stop"}
// Out: {type: "loading", done, total}, {type: "ready"}, {type: "failed", reason}
//      {type: "blocks", id, mode, blocks, done, count}, several times for a long text;
//        the last has done === count
//      {type: "error", id, reason}

import { Vstf } from "../src/vstf.js";
import { loadModel } from "./model.js";

const BATCH_MS = 100; // how long to collect finished blocks before sending them

let vstf = null;
let loading = null;
let current = null; // the id of the text being read

function load() {
  if (vstf || loading) return loading;
  let shown = 0;
  const onProgress = (done, total) => {
    if (done && done < total && performance.now() - shown < BATCH_MS) return;
    shown = performance.now();
    self.postMessage({ type: "loading", done, total });
  };
  loading = loadModel(onProgress)
    .then((buffer) => {
      vstf = new Vstf(buffer);
      self.postMessage({ type: "ready" });
    })
    .catch((e) => self.postMessage({ type: "failed", reason: e.message }))
    .finally(() => (loading = null));
  return loading;
}

// Lets waiting messages in, such as "stop".
const pause = () => new Promise((go) => setTimeout(go));

async function read({ id, text, width, mode }) {
  current = id;
  await load();
  if (!vstf || current !== id) return;
  try {
    const opened = vstf.open({ text, width, mode });
    const { count } = opened;
    let blocks = [];
    let done = 0;
    let sent = performance.now();
    const send = () => {
      self.postMessage({ type: "blocks", id, mode: opened.mode, blocks, done, count });
      blocks = [];
      sent = performance.now();
    };
    for (const block of opened.blocks) {
      blocks.push(block);
      done += 1;
      if (done < count && performance.now() - sent > BATCH_MS) {
        send();
        await pause();
        if (current !== id) return;
      }
    }
    send();
  } catch (e) {
    self.postMessage({ type: "error", id, reason: e.message });
  }
}

self.onmessage = ({ data }) => {
  if (data.type === "load") load();
  else if (data.type === "read") read(data);
  else if (data.type === "stop") current = null;
};
