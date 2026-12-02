import { execFile } from "node:child_process";
import {
  lstat,
  realpath,
  readFile,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { promisify } from "node:util";

const maxTextFileSize = 1024 * 1024;
const execGit = promisify(execFile);

export const tools = [
  {
    definition: {
      type: "function",
      function: {
        name: "read_text_file",
        description:
          "Reads a UTF-8 text file up to 1 MiB from within the FreePiolet directory. Provide a relative path.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path to a text file relative to the FreePiolet directory.",
            },
          },
          required: ["filePath"],
        },
      },
    },
    executor: async ({ filePath }) => {
      if (typeof filePath !== "string" || !filePath.trim()) {
        throw new Error("read_text_file requires a non-empty filePath.");
      }
      if (isAbsolute(filePath)) {
        throw new Error(
          "read_text_file requires a path relative to the FreePiolet directory.",
        );
      }

      const projectDirectory = await realpath(process.cwd());
      const resolvedPath = resolve(projectDirectory, filePath);
      const relativePath = relative(projectDirectory, resolvedPath);
      const parentPath = `..${process.platform === "win32" ? "\\" : "/"}`;
      if (
        !relativePath ||
        relativePath === ".." ||
        relativePath.startsWith(parentPath)
      ) {
        throw new Error(
          "read_text_file can only read files inside the FreePiolet directory.",
        );
      }

      const actualPath = await realpath(resolvedPath);
      const actualRelativePath = relative(projectDirectory, actualPath);
      if (
        !actualRelativePath ||
        actualRelativePath === ".." ||
        actualRelativePath.startsWith(parentPath)
      ) {
        throw new Error(
          "read_text_file can only read files inside the FreePiolet directory.",
        );
      }

      const fileStats = await stat(actualPath);
      if (!fileStats.isFile()) {
        throw new Error("read_text_file requires a regular file.");
      }
      if (fileStats.size > maxTextFileSize) {
        throw new Error("read_text_file only supports files up to 1 MiB.");
      }

      const contents = await readFile(actualPath);
      if (contents.includes(0)) {
        throw new Error("read_text_file only supports text files.");
      }
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(contents);
      } catch {
        throw new Error("read_text_file requires a UTF-8 text file.");
      }
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "write_text_file",
        description:
          "Creates or overwrites a UTF-8 text file within the FreePiolet directory. Provide a relative path and the full text content. The parent directory must already exist.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path to a text file relative to the FreePiolet directory.",
            },
            content: {
              type: "string",
              description: "The complete text content to write to the file.",
            },
          },
          required: ["filePath", "content"],
        },
      },
    },
    executor: async ({ filePath, content }) => {
      if (typeof filePath !== "string" || !filePath.trim()) {
        throw new Error("write_text_file requires a non-empty filePath.");
      }
      if (typeof content !== "string") {
        throw new Error("write_text_file requires content as a string.");
      }
      if (isAbsolute(filePath)) {
        throw new Error(
          "write_text_file requires a path relative to the FreePiolet directory.",
        );
      }

      const projectDirectory = await realpath(process.cwd());
      const resolvedPath = resolve(projectDirectory, filePath);
      const relativePath = relative(projectDirectory, resolvedPath);
      const parentPath = `..${process.platform === "win32" ? "\\" : "/"}`;
      if (
        !relativePath ||
        relativePath === ".." ||
        relativePath.startsWith(parentPath)
      ) {
        throw new Error(
          "write_text_file can only write files inside the FreePiolet directory.",
        );
      }

      let actualParentPath;
      try {
        actualParentPath = await realpath(dirname(resolvedPath));
      } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") {
          return `Error: Cannot write "${filePath}" because its parent directory does not exist or is not a directory. Create the directory first, then retry.`;
        }
        throw error;
      }

      const actualParentRelativePath = relative(
        projectDirectory,
        actualParentPath,
      );
      if (
        actualParentRelativePath === ".." ||
        actualParentRelativePath.startsWith(parentPath)
      ) {
        throw new Error(
          "write_text_file can only write files inside the FreePiolet directory.",
        );
      }

      const actualPath = resolve(actualParentPath, basename(resolvedPath));
      try {
        const fileStats = await lstat(actualPath);
        if (!fileStats.isFile()) {
          throw new Error(
            "write_text_file requires an existing target to be a regular, non-symlink file.",
          );
        }
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw error;
        }
      }

      await writeFile(actualPath, content, "utf8");
      return `Successfully wrote ${content.length} characters to "${filePath}".`;
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "git_commit",
        description:
          "Stages all changes in the current Git repository and creates a commit with the provided message and body.",
        parameters: {
          type: "object",
          properties: {
            message: {
              type: "string",
              description: "Short commit subject line.",
            },
            body: {
              type: "string",
              description: "Commit description/body.",
            },
          },
          required: ["message", "body"],
        },
      },
    },
    executor: async ({ message, body }) => {
      if (typeof message !== "string" || !message.trim()) {
        throw new Error("git_commit requires a non-empty message.");
      }
      if (typeof body !== "string") {
        throw new Error("git_commit requires body as a string.");
      }

      let changesStaged = false;
      try {
        const workingDirectory = await realpath(process.cwd());
        const { stdout: repositoryRootOutput } = await execGit(
          "git",
          ["rev-parse", "--show-toplevel"],
          { cwd: workingDirectory },
        );
        const repositoryRoot = repositoryRootOutput.trim();
        if (!repositoryRoot) {
          throw new Error("Git did not return the repository root.");
        }

        await execGit("git", ["add", "--all"], { cwd: repositoryRoot });
        changesStaged = true;
        const { stdout, stderr } = await execGit(
          "git",
          ["commit", "-m", message, "-m", body],
          { cwd: repositoryRoot },
        );
        return `Git commit created successfully.\n${stdout.trim() || stderr.trim()}`;
      } catch (error) {
        const detail =
          typeof error === "object" &&
          error !== null &&
          "stderr" in error &&
          typeof error.stderr === "string" &&
          error.stderr.trim()
            ? error.stderr.trim()
            : error instanceof Error
              ? error.message
              : String(error);
        const stagedNotice = changesStaged
          ? " All changes were staged, but no commit was created."
          : "";
        return `Error: Git commit failed: ${detail}.${stagedNotice}`;
      }
    },
  },
];
