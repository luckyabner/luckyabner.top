import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import sharp from "sharp";

const dist = new URL("../../dist/", import.meta.url);
const page = async path => JSDOM.fragment(await readFile(new URL(path, dist), "utf8"));

test("Projects is reachable from the main navigation and links to Capla on the App Store", async () => {
  for (const path of ["index.html", "photos/index.html"]) {
    assert.ok((await page(path)).querySelector('nav a[href="/projects/"]'), path);
  }
  const projects = await page("projects/index.html");
  assert.equal(projects.querySelector('nav [aria-current="page"]').getAttribute("href"), "/projects/");
  assert.ok(projects.querySelector('a[href^="https://apps.apple.com/"][href$="/id6838585523"]'));
});

test("Capla gallery links to local screenshots at their actual dimensions", async () => {
  const projects = await page("projects/index.html");
  const slides = [...projects.querySelectorAll("[data-capla-gallery] a")];
  assert.equal(slides.filter(link => !link.hidden).length, 1);
  for (const link of slides) {
    const file = new URL("." + link.getAttribute("href"), dist);
    const image = await sharp(await readFile(file)).metadata();
    assert.equal(image.width, Number(link.dataset.pswpWidth));
    assert.equal(image.height, Number(link.dataset.pswpHeight));
    assert.ok(link.dataset.photoTitle);
  }
});
