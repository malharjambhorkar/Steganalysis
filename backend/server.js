const cors = require("cors");
const express = require("express");
const multer = require("multer");
const fs = require("fs/promises");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const execFileAsync = promisify(execFile);
const app = express();

const PORT = process.env.PORT || 5000;
const backendRoot = __dirname;
const uploadRoot = path.join(backendRoot, "uploads");
const scanRoot = path.join(backendRoot, "scan-jobs");
const jarPath = path.join(backendRoot, "StegExpose.jar");

app.use(cors());
app.use(express.json());

const upload = multer({
  dest: uploadRoot,
  limits: {
    files: 12,
    fileSize: 20 * 1024 * 1024,
  },
});

const ensureDirectories = async () => {
  await Promise.all([
    fs.mkdir(uploadRoot, { recursive: true }),
    fs.mkdir(scanRoot, { recursive: true }),
  ]);
};

const normalizeName = (name) =>
  name.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/_+/g, "_");

const parseScanOutput = (output) => {
  const lines = output.split(/\r?\n/);
  const results = new Map();

  for (const line of lines) {
    const match = line.match(/^(.*) is suspicious\. Approximate amount of hidden data is (\d+) bytes\.$/);

    if (!match) {
      continue;
    }

    results.set(match[1].trim(), Number.parseInt(match[2], 10));
  }

  return results;
};

const cleanupPaths = async (paths) => {
  await Promise.all(
    paths.map((targetPath) =>
      fs.rm(targetPath, { recursive: true, force: true }).catch(() => undefined),
    ),
  );
};

app.get("/api/health", async (_req, res) => {
  await ensureDirectories();
  res.json({ ok: true });
});

app.post("/api/scan", upload.array("images", 12), async (req, res) => {
  const uploadedFiles = req.files ?? [];

  if (!uploadedFiles.length) {
    return res.status(400).json({ error: "No images were uploaded." });
  }

  await ensureDirectories();

  const jobId = `scan-${Date.now()}`;
  const jobDirectory = path.join(scanRoot, jobId);
  const startedAt = process.hrtime.bigint();

  try {
    await fs.mkdir(jobDirectory, { recursive: true });

    const copiedFiles = await Promise.all(
      uploadedFiles.map(async (file, index) => {
        const safeName = `${index + 1}-${normalizeName(file.originalname)}`;
        const targetPath = path.join(jobDirectory, safeName);
        await fs.copyFile(file.path, targetPath);

        return {
          name: safeName,
          originalName: file.originalname,
          path: targetPath,
          size: file.size,
          extension: path.extname(file.originalname).replace(".", "").toUpperCase() || "UNKNOWN",
        };
      }),
    );

    const { stdout, stderr } = await execFileAsync("java", ["-jar", jarPath, jobDirectory], {
      cwd: backendRoot,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });

    const suspiciousMap = parseScanOutput(stdout);

    const files = copiedFiles.map((file) => {
      const hiddenData = suspiciousMap.get(file.name) ?? 0;
      return {
        name: file.originalName,
        extension: file.extension,
        size: file.size,
        hiddenData,
        status: hiddenData > 0 ? "suspicious" : "clean",
      };
    });

    const suspiciousCount = files.filter((file) => file.status === "suspicious").length;
    const totalHiddenData = files.reduce((sum, file) => sum + file.hiddenData, 0);
    const maxHiddenData = files.reduce((max, file) => Math.max(max, file.hiddenData), 0);
    const scanTimeMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
    const imagesPerSecond = files.length > 0 ? files.length / (scanTimeMs / 1000) : 0;

    res.json({
      jobId,
      stdout,
      stderr,
      files,
      summary: {
        totalFiles: files.length,
        suspiciousCount,
        cleanCount: files.length - suspiciousCount,
        totalHiddenData,
        maxHiddenData,
        scanTimeMs,
        imagesPerSecond,
      },
    });
  } catch (error) {
    const message =
      error.code === "ENOENT"
        ? "Java runtime or StegExpose.jar could not be found on the server."
        : "Image scan failed.";

    res.status(500).json({
      error: message,
      details: error.message,
    });
  } finally {
    await cleanupPaths([jobDirectory, ...uploadedFiles.map((file) => file.path)]);
  }
});

ensureDirectories()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  })
  .catch((error) => {
    console.error("Failed to prepare backend directories.", error);
    process.exit(1);
  });
