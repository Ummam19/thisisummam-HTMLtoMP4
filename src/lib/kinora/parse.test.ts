import assert from "node:assert/strict";
import test from "node:test";
import { DEMO_HTML } from "./demo.ts";
import {
  chooseFps,
  describeRatio,
  fitOutput,
  parseExplicitDuration,
  parseStage,
  rewriteAssets,
} from "./parse.ts";

test("demo stage is a 9:16 poster", () => {
  const stage = parseStage(DEMO_HTML);
  assert.ok(stage);
  assert.equal(stage.width, 540);
  assert.equal(stage.height, 960);
  assert.equal(stage.source, "explicit");
  assert.equal(describeRatio(stage.width, stage.height), "9:16");
});

test("explicit duration meta and data attribute", () => {
  assert.equal(parseExplicitDuration(`<meta name="duration" content="4s">`), 4000);
  assert.equal(parseExplicitDuration(`<meta content="2.5s" name="kinora:duration">`), 2500);
  assert.equal(parseExplicitDuration(`<body data-duration="4000">`), 4000);
  assert.equal(parseExplicitDuration(`<p>no duration</p>`), null);
});

test("output size keeps small stages and downscales tall ones", () => {
  assert.deepEqual(fitOutput(540, 960), { width: 540, height: 960, zoom: 1 });
  const tall = fitOutput(1080, 1920);
  assert.equal(tall.width, 720);
  assert.equal(tall.height, 1280);
  assert.ok(Math.abs(tall.zoom - 720 / 1080) < 0.001);
});

test("fps drops when the frame is large", () => {
  assert.equal(chooseFps(4000, 540, 960), 24);
  assert.equal(chooseFps(4000, 720, 1280), 12);
});

test("relative assets are rewritten to blob urls", () => {
  const html = `<img src="./hero.png"><link rel="stylesheet" href="style.css">`;
  const out = rewriteAssets(html, [
    { path: "hero.png", url: "blob:hero" },
    { path: "css/style.css", url: "blob:css" },
  ]);
  assert.match(out, /src="blob:hero"/);
  assert.match(out, /href="blob:css"/);
});
