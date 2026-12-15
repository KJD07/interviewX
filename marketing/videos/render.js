// Renders a film page frame by frame through its seek(t).
//   node render.js <page.html> video <out.mp4> <seconds>     lossless-ish master, 30 fps
//   node render.js <page.html> stills <dir> <t1> <t2> ...    single frames for review
// Needs Google Chrome and puppeteer-core (or playwright) on NODE_PATH, plus ffmpeg.
const path = require("path");
const { spawn } = require("child_process");

async function open(file) {
  let browser, page;
  try {
    const { chromium } = require("playwright");
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  } catch {
    // puppeteer-core is ESM-only in recent versions: resolve it (NODE_PATH works) and import it.
    const { pathToFileURL } = require("url");
    const puppeteer = (await import(pathToFileURL(require.resolve("puppeteer-core")).href)).default;
    browser = await puppeteer.launch({
      executablePath: process.env.CHROME || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      headless: true,
      args: ["--allow-file-access-from-files", "--force-color-profile=srgb", "--hide-scrollbars"],
    });
    page = await browser.newPage();
    await page.setViewport({ width: 1920, height: 1080, deviceScaleFactor: 1 });
  }
  await page.goto("file://" + path.resolve(file));
  await page.evaluate(async () => {
    await Promise.all([400, 700].map((w) => document.fonts.load(`${w} 40px "DM Sans"`)));
    await document.fonts.ready;
  });
  const ok = await page.evaluate(() => document.fonts.check('700 40px "DM Sans"'));
  if (!ok) throw new Error("DM Sans did not load");
  return { browser, page };
}

(async () => {
  const [, , file, mode, out, ...rest] = process.argv;
  const { browser, page } = await open(file);
  if (mode === "stills") {
    for (const t of rest) {
      await page.evaluate((t) => seek(t), parseFloat(t));
      await page.screenshot({ path: path.join(out, `${path.basename(file, ".html")}_${t}.png`) });
    }
  } else {
    const fps = 30, n = Math.round(fps * parseFloat(rest[0]));
    const ff = spawn("ffmpeg", ["-y", "-loglevel", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "png", "-i", "-",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "8", "-pix_fmt", "yuv444p", out], { stdio: ["pipe", "inherit", "inherit"] });
    for (let i = 0; i < n; i++) {
      await page.evaluate((t) => seek(t), i / fps);
      const buf = await page.screenshot({ type: "png" });
      if (!ff.stdin.write(buf)) await new Promise((r) => ff.stdin.once("drain", r));
      if (i % 150 === 0) console.error(path.basename(file), "frame", i, "/", n);
    }
    ff.stdin.end();
    await new Promise((r) => ff.on("close", r));
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
