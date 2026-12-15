// Standalone converter for src/images. The gallery uses photos:prepare instead.
import { readdir, unlink, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { parseArgs } from "node:util";
import sharp from "sharp";

const { values } = parseArgs({ options: { "delete-original": { type: "boolean" } } });
const directory = "src/images";
const entries = await readdir(directory, { withFileTypes: true }).catch(error => {
  if (error.code !== "ENOENT") throw error;
  console.log(`No images to convert in ${directory}.`);
  return [];
});

for (const file of entries) {
  if (!file.isFile() || !/\.(?:jpe?g|png)$/i.test(file.name)) continue;
  const input = join(directory, file.name);
  const output = join(directory, parse(file.name).name + ".webp");
  try {
    const webp = await sharp(input).rotate().webp({ quality: 85 }).toBuffer();
    await writeFile(output, webp, { flag: "wx" });
    if (values["delete-original"]) await unlink(input);
    console.log(`${input} → ${output}`);
  } catch (error) {
    process.exitCode = 1;
    console.error(`${input}: ${error.message}`);
  }
}
