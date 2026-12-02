import { execFile } from "node:child_process";
import { createReadStream } from "node:fs";
import {
  lstat,
  mkdir,
  realpath,
  readFile,
  readdir,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { promisify } from "node:util";

const maxTextFileSize = 1024 * 1024;
const coAuthorTrailer =
  "Co-authored-by: FreePiolet <freepiolet@users.noreply.github.com>";
const execGit = promisify(execFile);

export const tools = [
  {
    definition: {
      type: "function",
      function: {
        name: "load_coding_skill",
        description:
          "Required before responding to or acting on any coding-related request, Returns the coding workflow to follow. load this skill before you talk if task is coding related",
        parameters: {
          type: "object",
          properties: {},
        },
      },
    },
    executor: () =>
      `Coding skill:
- Inspect the relevant codebase/repo and existing project conventions before drawing conclusions or making changes.`,
  },
  {
    definition: {
      type: "function",
      function: {
        name: "list_files",
        description:
          "Lists only the immediate file and folder names in the specified directory. Call repeatedly to explore nested folders. Relative paths start from the current working directory; absolute paths are also accepted.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Directory path, relative to the current working directory or absolute.",
            },
          },
          required: ["path"],
        },
      },
    },
    executor: async ({ path }) => {
      if (typeof path !== "string" || !path.trim()) {
        throw new Error("list_files requires a non-empty path.");
      }

      const directoryPath = await realpath(resolve(process.cwd(), path));
      const directoryStats = await stat(directoryPath);
      if (!directoryStats.isDirectory()) {
        throw new Error("list_files requires a directory path.");
      }

      const entries = await readdir(directoryPath, { withFileTypes: true });
      const visibleEntries = entries.filter(
        (entry) => entry.isDirectory() || entry.isFile(),
      );
      if (visibleEntries.length === 0) {
        return "Directory is empty.";
      }
      return visibleEntries
        .map((entry) => `${entry.isDirectory() ? "folder" : "file"}: ${entry.name}`)
        .join("\n");
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "search_file_contents",
        description:
          "Searches file contents recursively under the specified directory for an exact, case-sensitive text pattern and returns absolute paths of matching files. Use this to find text inside files, not to find files by name. The pattern is treated as literal text.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Directory to search, relative to the current working directory or absolute.",
            },
            pattern: {
              type: "string",
              description: "Exact text to find in file contents.",
            },
          },
          required: ["path", "pattern"],
        },
      },
    },
    executor: async ({ path, pattern }) => {
      if (typeof path !== "string" || !path.trim()) {
        throw new Error("search_file_contents requires a non-empty path.");
      }
      if (typeof pattern !== "string" || !pattern) {
        throw new Error("search_file_contents requires a non-empty pattern.");
      }

      const searchDirectory = await realpath(resolve(process.cwd(), path));
      const searchDirectoryStats = await stat(searchDirectory);
      if (!searchDirectoryStats.isDirectory()) {
        throw new Error("search_file_contents requires a directory path.");
      }

      const patternBytes = Buffer.from(pattern, "utf8");
      const matches = [];
      const directories = [searchDirectory];

      while (directories.length > 0) {
        const directoryPath = directories.pop();
        const entries = await readdir(directoryPath, { withFileTypes: true });
        for (const entry of entries) {
          const entryPath = resolve(directoryPath, entry.name);
          if (entry.isDirectory()) {
            directories.push(entryPath);
          } else if (entry.isFile()) {
            let overlap = Buffer.alloc(0);
            let foundPattern = false;

            for await (const chunk of createReadStream(entryPath)) {
              if (chunk.includes(0)) {
                foundPattern = false;
                break;
              }

              const searchable = overlap.length
                ? Buffer.concat([overlap, chunk])
                : chunk;
              if (searchable.indexOf(patternBytes) !== -1) {
                foundPattern = true;
              }

              const overlapLength = Math.min(
                patternBytes.length - 1,
                searchable.length,
              );
              overlap = searchable.subarray(
                searchable.length - overlapLength,
              );
            }

            if (foundPattern) {
              matches.push(entryPath);
            }
          }
        }
      }

      return matches.length > 0
        ? matches.sort().join("\n")
        : "No files matched the content pattern.";
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "search_files_by_name",
        description:
          "Finds files recursively under the specified directory whose file names contain the exact, case-sensitive pattern. Returns absolute paths. Use this to find a file by name, not to search inside file contents.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Directory to search, relative to the current working directory or absolute.",
            },
            pattern: {
              type: "string",
              description: "Exact, case-sensitive text contained in the file name.",
            },
          },
          required: ["path", "pattern"],
        },
      },
    },
    executor: async ({ path, pattern }) => {
      if (typeof path !== "string" || !path.trim()) {
        throw new Error("search_files_by_name requires a non-empty path.");
      }
      if (typeof pattern !== "string" || !pattern) {
        throw new Error("search_files_by_name requires a non-empty pattern.");
      }

      const searchDirectory = await realpath(resolve(process.cwd(), path));
      const searchDirectoryStats = await stat(searchDirectory);
      if (!searchDirectoryStats.isDirectory()) {
        throw new Error("search_files_by_name requires a directory path.");
      }

      const matches = [];
      const directories = [searchDirectory];

      while (directories.length > 0) {
        const directoryPath = directories.pop();
        const entries = await readdir(directoryPath, { withFileTypes: true });
        for (const entry of entries) {
          const entryPath = resolve(directoryPath, entry.name);
          if (entry.isDirectory()) {
            directories.push(entryPath);
          } else if (entry.isFile() && entry.name.includes(pattern)) {
            matches.push(entryPath);
          }
        }
      }

      return matches.length > 0
        ? matches.sort().join("\n")
        : "No files matched the file-name pattern.";
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "read_text_file",
        description:
          "Reads the full contents of a UTF-8 text file up to 1 MiB. Relative paths start from the current working directory; absolute paths are also accepted.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path to a text file, relative to the current working directory or absolute.",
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

      const actualPath = await realpath(resolve(process.cwd(), filePath));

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
          "Creates or overwrites a UTF-8 text file at the specified path. Provide the full text content. Relative paths start from the current working directory; absolute paths are also accepted. The parent directory must already exist.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path to a text file, relative to the current working directory or absolute.",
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
      const resolvedPath = resolve(process.cwd(), filePath);

      let actualParentPath;
      try {
        actualParentPath = await realpath(dirname(resolvedPath));
      } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") {
          return `Error: Cannot write "${filePath}" because its parent directory does not exist or is not a directory. Create the directory first, then retry.`;
        }
        throw error;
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
        name: "create_directory",
        description:
          "Creates a directory at the specified path, including missing parent directories. Relative paths start from the current working directory; absolute paths are also accepted.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Directory path, relative to the current working directory or absolute.",
            },
          },
          required: ["path"],
        },
      },
    },
    executor: async ({ path }) => {
      if (typeof path !== "string" || !path.trim()) {
        throw new Error("create_directory requires a non-empty path.");
      }

      const directoryPath = resolve(process.cwd(), path);
      await mkdir(directoryPath, { recursive: true });
      return `Successfully created directory "${path}".`;
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "delete_file",
        description:
          "Deletes a regular, non-symlink file at the specified path. Relative paths start from the current working directory; absolute paths are also accepted.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path to the file to delete, relative to the current working directory or absolute.",
            },
          },
          required: ["filePath"],
        },
      },
    },
    executor: async ({ filePath, path }) => {
      filePath ??= path;
      if (typeof filePath !== "string" || !filePath.trim()) {
        throw new Error("delete_file requires a non-empty filePath.");
      }

      const filePathResolved = resolve(process.cwd(), filePath);
      let fileStats;
      try {
        fileStats = await lstat(filePathResolved);
      } catch (error) {
        if (error.code === "ENOENT") {
          throw new Error(`delete_file could not find "${filePath}".`);
        }
        throw error;
      }
      if (!fileStats.isFile()) {
        throw new Error("delete_file requires a regular, non-symlink file.");
      }

      await unlink(filePathResolved);
      return `Successfully deleted file "${filePath}".`;
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "delete_folder",
        description:
          "Deletes a directory and all of its contents. Relative paths start from the current working directory; absolute paths are also accepted.",
        parameters: {
          type: "object",
          properties: {
            folderPath: {
              type: "string",
              description: "Path to the folder to delete, relative to the current working directory or absolute.",
            },
          },
          required: ["folderPath"],
        },
      },
    },
    executor: async ({ folderPath, path }) => {
      folderPath ??= path;
      if (typeof folderPath !== "string" || !folderPath.trim()) {
        throw new Error("delete_folder requires a non-empty folderPath.");
      }

      const folderPathResolved = resolve(process.cwd(), folderPath);
      let folderStats;
      try {
        folderStats = await lstat(folderPathResolved);
      } catch (error) {
        if (error.code === "ENOENT") {
          throw new Error(`delete_folder could not find "${folderPath}".`);
        }
        throw error;
      }
      if (!folderStats.isDirectory()) {
        throw new Error("delete_folder requires a directory, not a file or symlink.");
      }

      await rm(folderPathResolved, { recursive: true });
      return `Successfully deleted folder "${folderPath}".`;
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "git_commit",
        description:
          "Stages all changes in the current Git repository and creates a commit with the provided message and body. Adds FreePiolet as a co-author.",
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
        const commitBody = body
          .split(/\r?\n/)
          .some((line) => line.trim() === coAuthorTrailer)
          ? body
          : `${body.trimEnd()}${body.trimEnd() ? "\n\n" : ""}${coAuthorTrailer}`;
        const { stdout, stderr } = await execGit(
          "git",
          ["commit", "-m", message, "-m", commitBody],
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
