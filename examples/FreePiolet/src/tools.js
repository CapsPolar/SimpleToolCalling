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
import {
  basename,
  dirname,
  isAbsolute,
  relative,
  resolve,
  sep,
} from "node:path";
import { promisify } from "node:util";

const maxTextFileSize = 1024 * 1024;
const coAuthorTrailer =
  "Co-authored-by: FreePiolet <freepiolet@users.noreply.github.com>";
const execGit = promisify(execFile);

function assertWithinWorkingDirectory(workingDirectory, path, toolName) {
  const relativePath = relative(workingDirectory, path);
  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  ) {
    throw new Error(pathScopeError(toolName));
  }
}

function pathScopeError(toolName) {
  return `${toolName} accepts only paths relative to the current working directory that stay inside it. Use "." for its root or a path such as "src/file.js" for items inside the repo; absolute paths and paths such as "../other" are not allowed.`;
}

function resolveWorkingDirectoryPath(workingDirectory, path, toolName) {
  if (isAbsolute(path)) {
    throw new Error(pathScopeError(toolName));
  }
  const resolvedPath = resolve(workingDirectory, path);
  assertWithinWorkingDirectory(workingDirectory, resolvedPath, toolName);
  return resolvedPath;
}

async function findExistingPathWithinWorkingDirectory(
  workingDirectory,
  path,
  toolName,
) {
  let candidatePath = path;
  while (true) {
    try {
      const actualPath = await realpath(candidatePath);
      assertWithinWorkingDirectory(workingDirectory, actualPath, toolName);
      return;
    } catch (error) {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") {
        throw error;
      }

      const parentPath = dirname(candidatePath);
      if (parentPath === candidatePath) {
        throw error;
      }
      candidatePath = parentPath;
    }
  }
}

export const tools = [
  {
    definition: {
      type: "function",
      function: {
        name: "list_files",
        description:
          "Lists only the immediate file and folder names in the specified directory. Call repeatedly to explore nested folders. Use paths relative to the current working directory (for example, '.' or 'src'); absolute paths are not accepted.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Directory path relative to the current working directory, such as '.' or 'src'.",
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

      const workingDirectory = await realpath(process.cwd());
      const requestedPath = resolveWorkingDirectoryPath(
        workingDirectory,
        path,
        "list_files",
      );
      const directoryPath = await realpath(requestedPath);
      assertWithinWorkingDirectory(
        workingDirectory,
        directoryPath,
        "list_files",
      );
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
        name: "search_files",
        description:
          "Searches recursively under the specified directory for files whose names or contents contain the given text. Use a path relative to the current working directory (for example, '.' or 'src'); absolute paths are not accepted. Returns relative paths grouped by match type.",
        parameters: {
          type: "object",
          properties: {
            path: {
              type: "string",
              description: "Directory to search, relative to the current working directory, such as '.' or 'src'.",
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
        throw new Error("search_files requires a non-empty path.");
      }
      if (typeof pattern !== "string" || !pattern) {
        throw new Error("search_files requires a non-empty pattern.");
      }

      const workingDirectory = await realpath(process.cwd());
      const requestedPath = resolveWorkingDirectoryPath(
        workingDirectory,
        path,
        "search_files",
      );
      const searchDirectory = await realpath(requestedPath);
      assertWithinWorkingDirectory(
        workingDirectory,
        searchDirectory,
        "search_files",
      );
      const searchDirectoryStats = await stat(searchDirectory);
      if (!searchDirectoryStats.isDirectory()) {
        throw new Error("search_files requires a directory path.");
      }

      const patternBytes = Buffer.from(pattern, "utf8");
      const nameMatches = [];
      const contentMatches = [];
      const directories = [searchDirectory];

      while (directories.length > 0) {
        const directoryPath = directories.pop();
        const entries = await readdir(directoryPath, { withFileTypes: true });
        for (const entry of entries) {
          const entryPath = resolve(directoryPath, entry.name);
          if (entry.isDirectory()) {
            directories.push(entryPath);
          } else if (entry.isFile()) {
            if (entry.name.includes(pattern)) {
              nameMatches.push(relative(workingDirectory, entryPath));
            }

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
              contentMatches.push(relative(workingDirectory, entryPath));
            }
          }
        }
      }

      if (nameMatches.length === 0 && contentMatches.length === 0) {
        return "No files matched the name or content pattern.";
      }

      const results = [];
      if (nameMatches.length > 0) {
        results.push(`File name matches:\n${nameMatches.sort().join("\n")}`);
      }
      if (contentMatches.length > 0) {
        results.push(`Content matches:\n${contentMatches.sort().join("\n")}`);
      }
      return results.join("\n\n");
    },
  },
  {
    definition: {
      type: "function",
      function: {
        name: "read_text_file",
        description:
          "Reads the contents of a file. Use a path relative to the current working directory (for example, 'README.md' or 'src/main.js'); absolute paths are not accepted.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path relative to the current working directory, such as 'README.md' or 'src/main.js'.",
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

      const workingDirectory = await realpath(process.cwd());
      const requestedPath = resolveWorkingDirectoryPath(
        workingDirectory,
        filePath,
        "read_text_file",
      );
      const actualPath = await realpath(requestedPath);
      assertWithinWorkingDirectory(
        workingDirectory,
        actualPath,
        "read_text_file",
      );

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
          "Creates or overwrites a file with the provided content. Use a path relative to the current working directory; absolute paths are not accepted. The parent directory must already exist.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path relative to the current working directory, such as 'src/new-file.js'.",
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
      const workingDirectory = await realpath(process.cwd());
      const resolvedPath = resolveWorkingDirectoryPath(
        workingDirectory,
        filePath,
        "write_text_file",
      );

      let actualParentPath;
      try {
        actualParentPath = await realpath(dirname(resolvedPath));
      } catch (error) {
        if (error.code === "ENOENT" || error.code === "ENOTDIR") {
          return `Error: Cannot write "${filePath}" because its parent directory does not exist or is not a directory. Create the directory first, then retry.`;
        }
        throw error;
      }

      assertWithinWorkingDirectory(
        workingDirectory,
        actualParentPath,
        "write_text_file",
      );
      const actualPath = resolve(actualParentPath, basename(resolvedPath));
      assertWithinWorkingDirectory(
        workingDirectory,
        actualPath,
        "write_text_file",
      );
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
        name: "edit_file",
        description:
          "Replaces the first occurrence of exact text in an existing file. Provide the text to find and its replacement. Use a path relative to the current working directory; absolute paths are not accepted.",
        parameters: {
          type: "object",
          properties: {
            filePath: {
              type: "string",
              description: "Path relative to the current working directory, such as 'src/main.js'.",
            },
            oldText: {
              type: "string",
              description: "Exact text to replace at its first occurrence.",
            },
            newText: {
              type: "string",
              description: "Replacement text; may be empty.",
            },
          },
          required: ["filePath", "oldText", "newText"],
        },
      },
    },
    executor: async ({ filePath, oldText, newText }) => {
      if (typeof filePath !== "string" || !filePath.trim()) {
        throw new Error("edit_file requires a non-empty filePath.");
      }
      if (typeof oldText !== "string" || !oldText) {
        throw new Error("edit_file requires non-empty oldText.");
      }
      if (typeof newText !== "string") {
        throw new Error("edit_file requires newText as a string.");
      }

      const workingDirectory = await realpath(process.cwd());
      const resolvedPath = resolveWorkingDirectoryPath(
        workingDirectory,
        filePath,
        "edit_file",
      );
      const actualPath = await realpath(resolvedPath);
      assertWithinWorkingDirectory(
        workingDirectory,
        actualPath,
        "edit_file",
      );

      const fileStats = await lstat(actualPath);
      if (!fileStats.isFile()) {
        throw new Error("edit_file requires a regular, non-symlink file.");
      }
      if (fileStats.size > maxTextFileSize) {
        throw new Error("edit_file only supports files up to 1 MiB.");
      }

      const contents = await readFile(actualPath);
      if (contents.includes(0)) {
        throw new Error("edit_file only supports text files.");
      }
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(contents);
      } catch {
        throw new Error("edit_file requires a UTF-8 text file.");
      }

      const firstMatch = text.indexOf(oldText);
      if (firstMatch === -1) {
        throw new Error("edit_file could not find oldText in the file.");
      }

      const updatedText =
        text.slice(0, firstMatch) +
        newText +
        text.slice(firstMatch + oldText.length);
      await writeFile(actualPath, updatedText, "utf8");
      return `Successfully edited "${filePath}".`;
    },
  },
  // {
  //   definition: {
  //     type: "function",
  //     function: {
  //       name: "create_directory",
  //       description:
  //         "Creates a directory at the specified path, including missing parent directories. Use a path relative to the current working directory; absolute paths are not accepted.",
  //       parameters: {
  //         type: "object",
  //         properties: {
  //           path: {
  //             type: "string",
  //             description: "Directory path relative to the current working directory, such as 'src/new-folder'.",
  //           },
  //         },
  //         required: ["path"],
  //       },
  //     },
  //   },
  //   executor: async ({ path }) => {
  //     if (typeof path !== "string" || !path.trim()) {
  //       throw new Error("create_directory requires a non-empty path.");
  //     }

  //     const workingDirectory = await realpath(process.cwd());
  //     const directoryPath = resolveWorkingDirectoryPath(
  //       workingDirectory,
  //       path,
  //       "create_directory",
  //     );
  //     await findExistingPathWithinWorkingDirectory(
  //       workingDirectory,
  //       directoryPath,
  //       "create_directory",
  //     );
  //     await mkdir(directoryPath, { recursive: true });
  //     const actualPath = await realpath(directoryPath);
  //     assertWithinWorkingDirectory(
  //       workingDirectory,
  //       actualPath,
  //       "create_directory",
  //     );
  //     return `Successfully created directory "${path}".`;
  //   },
  // },
  // {
  //   definition: {
  //     type: "function",
  //     function: {
  //       name: "delete_file",
  //       description:
  //         "Deletes a file at the specified path. Use a path relative to the current working directory; absolute paths are not accepted.",
  //       parameters: {
  //         type: "object",
  //         properties: {
  //           filePath: {
  //             type: "string",
  //             description: "Path to the file relative to the current working directory.",
  //           },
  //         },
  //         required: ["filePath"],
  //       },
  //     },
  //   },
  //   executor: async ({ filePath, path }) => {
  //     filePath ??= path;
  //     if (typeof filePath !== "string" || !filePath.trim()) {
  //       throw new Error("delete_file requires a non-empty filePath.");
  //     }

  //     const workingDirectory = await realpath(process.cwd());
  //     const requestedPath = resolveWorkingDirectoryPath(
  //       workingDirectory,
  //       filePath,
  //       "delete_file",
  //     );
  //     let actualParentPath;
  //     try {
  //       actualParentPath = await realpath(dirname(requestedPath));
  //     } catch (error) {
  //       if (error.code === "ENOENT" || error.code === "ENOTDIR") {
  //         throw new Error(`delete_file could not find "${filePath}".`);
  //       }
  //       throw error;
  //     }
  //     assertWithinWorkingDirectory(
  //       workingDirectory,
  //       actualParentPath,
  //       "delete_file",
  //     );
  //     const filePathResolved = resolve(
  //       actualParentPath,
  //       basename(requestedPath),
  //     );
  //     let fileStats;
  //     try {
  //       fileStats = await lstat(filePathResolved);
  //     } catch (error) {
  //       if (error.code === "ENOENT") {
  //         throw new Error(`delete_file could not find "${filePath}".`);
  //       }
  //       throw error;
  //     }
  //     if (!fileStats.isFile()) {
  //       throw new Error("delete_file requires a regular, non-symlink file.");
  //     }

  //     await unlink(filePathResolved);
  //     return `Successfully deleted file "${filePath}".`;
  //   },
  // },
  // {
  //   definition: {
  //     type: "function",
  //     function: {
  //       name: "delete_folder",
  //       description:
  //         "Deletes a directory and all of its contents. Use a path relative to the current working directory; absolute paths are not accepted.",
  //       parameters: {
  //         type: "object",
  //         properties: {
  //           folderPath: {
  //             type: "string",
  //             description:
  //               "Path to the folder relative to the current working directory.",
  //           },
  //         },
  //         required: ["folderPath"],
  //       },
  //     },
  //   },
  //   executor: async ({ folderPath, path }) => {
  //     folderPath ??= path;
  //     if (typeof folderPath !== "string" || !folderPath.trim()) {
  //       throw new Error("delete_folder requires a non-empty folderPath.");
  //     }

  //     const workingDirectory = await realpath(process.cwd());
  //     const requestedPath = resolveWorkingDirectoryPath(
  //       workingDirectory,
  //       folderPath,
  //       "delete_folder",
  //     );
  //     if (requestedPath === workingDirectory) {
  //       throw new Error("delete_folder cannot delete the working directory.");
  //     }
  //     let actualParentPath;
  //     try {
  //       actualParentPath = await realpath(dirname(requestedPath));
  //     } catch (error) {
  //       if (error.code === "ENOENT" || error.code === "ENOTDIR") {
  //         throw new Error(`delete_folder could not find "${folderPath}".`);
  //       }
  //       throw error;
  //     }
  //     assertWithinWorkingDirectory(
  //       workingDirectory,
  //       actualParentPath,
  //       "delete_folder",
  //     );
  //     const folderPathResolved = resolve(
  //       actualParentPath,
  //       basename(requestedPath),
  //     );
  //     let folderStats;
  //     try {
  //       folderStats = await lstat(folderPathResolved);
  //     } catch (error) {
  //       if (error.code === "ENOENT") {
  //         throw new Error(`delete_folder could not find "${folderPath}".`);
  //       }
  //       throw error;
  //     }
  //     if (!folderStats.isDirectory()) {
  //       throw new Error("delete_folder requires a directory, not a file or symlink.");
  //     }

  //     await rm(folderPathResolved, { recursive: true });
  //     return `Successfully deleted folder "${folderPath}".`;
  //   },
  // },
  // {
  //   definition: {
  //     type: "function",
  //     function: {
  //       name: "git_commit",
  //       description:
  //         "Stages all changes in the current Git repository and creates a commit with the provided message and body. Adds FreePiolet as a co-author.",
  //       parameters: {
  //         type: "object",
  //         properties: {
  //           message: {
  //             type: "string",
  //             description: "Short commit subject line.",
  //           },
  //           body: {
  //             type: "string",
  //             description: "Commit description/body.",
  //           },
  //         },
  //         required: ["message", "body"],
  //       },
  //     },
  //   },
  //   executor: async ({ message, body }) => {
  //     if (typeof message !== "string" || !message.trim()) {
  //       throw new Error("git_commit requires a non-empty message.");
  //     }
  //     if (typeof body !== "string") {
  //       throw new Error("git_commit requires body as a string.");
  //     }

  //     let changesStaged = false;
  //     try {
  //       const workingDirectory = await realpath(process.cwd());
  //       const { stdout: repositoryRootOutput } = await execGit(
  //         "git",
  //         ["rev-parse", "--show-toplevel"],
  //         { cwd: workingDirectory },
  //       );
  //       const repositoryRoot = repositoryRootOutput.trim();
  //       if (!repositoryRoot) {
  //         throw new Error("Git did not return the repository root.");
  //       }

  //       await execGit("git", ["add", "--all"], { cwd: repositoryRoot });
  //       changesStaged = true;
  //       const commitBody = body
  //         .split(/\r?\n/)
  //         .some((line) => line.trim() === coAuthorTrailer)
  //         ? body
  //         : `${body.trimEnd()}${body.trimEnd() ? "\n\n" : ""}${coAuthorTrailer}`;
  //       const { stdout, stderr } = await execGit(
  //         "git",
  //         ["commit", "-m", message, "-m", commitBody],
  //         { cwd: repositoryRoot },
  //       );
  //       return `Git commit created successfully.\n${stdout.trim() || stderr.trim()}`;
  //     } catch (error) {
  //       const detail =
  //         typeof error === "object" &&
  //           error !== null &&
  //           "stderr" in error &&
  //           typeof error.stderr === "string" &&
  //           error.stderr.trim()
  //           ? error.stderr.trim()
  //           : error instanceof Error
  //             ? error.message
  //             : String(error);
  //       const stagedNotice = changesStaged
  //         ? " All changes were staged, but no commit was created."
  //         : "";
  //       return `Error: Git commit failed: ${detail}.${stagedNotice}`;
  //     }
  //   },
  // },
];
