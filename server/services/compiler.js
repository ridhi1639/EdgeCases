import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from '../src/config.js';
import { HttpError } from '../src/errors.js';

export const SUPPORTED_LANGUAGES = ['python', 'javascript', 'cpp', 'java'];

const LANGUAGE_ALIASES = {
  py: 'python',
  python: 'python',
  python3: 'python',
  js: 'javascript',
  node: 'javascript',
  nodejs: 'javascript',
  javascript: 'javascript',
  cpp: 'cpp',
  'c++': 'cpp',
  java: 'java',
};

const JUDGE0_LANGUAGE_IDS = {
  python: 92,     // Python (3.11.2)
  javascript: 97, // JavaScript (Node.js 20.17.0)
  cpp: 105,       // C++ (GCC 14.1.0)
  java: 91,       // Java (JDK 17.0.6)
};

const PISTON_RUNTIMES = {
  python: { language: 'python', version: '3.10.0', filename: 'main.py' },
  javascript: { language: 'javascript', version: '18.15.0', filename: 'main.js' },
  cpp: { language: 'c++', version: '10.2.0', filename: 'main.cpp' },
  java: { language: 'java', version: '15.0.2', filename: 'Main.java' },
};

const MAX_OUTPUT_BYTES = 128 * 1024;

export function normalizeLanguage(language) {
  const key = String(language || '').trim().toLowerCase();
  const normalized = LANGUAGE_ALIASES[key];
  if (!normalized || !SUPPORTED_LANGUAGES.includes(normalized)) {
    throw new HttpError(
      400,
      `Unsupported language "${language}". Supported languages: ${SUPPORTED_LANGUAGES.join(', ')}.`
    );
  }
  return normalized;
}

function toBase64(text) {
  return Buffer.from(text ?? '', 'utf8').toString('base64');
}

function fromBase64(b64) {
  if (!b64) return '';
  try {
    return Buffer.from(b64, 'base64').toString('utf8');
  } catch {
    return String(b64);
  }
}

function formatRuntime(ms) {
  if (ms === null || ms === undefined || Number.isNaN(ms)) return '0 ms';
  return `${Math.max(1, Math.round(ms))} ms`;
}

function formatMemory(kb) {
  if (kb === null || kb === undefined || Number.isNaN(kb) || kb <= 0) return '0.0 MB';
  return `${(kb / 1024).toFixed(1)} MB`;
}

function mapJudge0Status(statusId, stderr, compileOutput) {
  if (statusId === 3) return 'Accepted';
  if (statusId === 4) return 'Wrong Answer';
  if (statusId === 5) return 'Time Limit Exceeded';
  if (statusId === 6) return 'Compilation Error';
  if (statusId >= 7 && statusId <= 14) return 'Runtime Error';
  if (compileOutput && compileOutput.trim()) return 'Compilation Error';
  if (stderr && stderr.trim()) return 'Runtime Error';
  return 'Runtime Error';
}

function buildHeaders() {
  const headers = { 'Content-Type': 'application/json' };
  if (config.compilerApiKey) {
    if (config.compilerApiHost) {
      headers['X-RapidAPI-Key'] = config.compilerApiKey;
      headers['X-RapidAPI-Host'] = config.compilerApiHost;
    } else {
      headers['X-Auth-Token'] = config.compilerApiKey;
      headers['Authorization'] = `Bearer ${config.compilerApiKey}`;
    }
  }
  return headers;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function validateRemoteUrl(url) {
  if (!url || !/^https?:\/\//i.test(url)) {
    throw new Error(`Invalid COMPILER_API_URL: "${url}"`);
  }
}

async function executeViaJudge0({ language, code, stdin = '', timeLimitMs = 5000 }) {
  validateRemoteUrl(config.compilerApiUrl);

  const languageId = JUDGE0_LANGUAGE_IDS[language];
  const timeoutMs = Math.max(config.compilerTimeoutMs, timeLimitMs + 8000);
  // Allow >= 3s cpu_time_limit on Judge0 CE so Python/Node/JVM startup overhead doesn't cause false TLEs
  const cpuTimeLimit = Math.min(15, Math.max(3, Math.ceil(timeLimitMs / 1000) + 2));
  const headers = buildHeaders();

  let preparedCode = code;
  if (language === 'java' && !/\bclass\s+Main\b/.test(preparedCode)) {
    preparedCode = preparedCode.replace(/\bpublic\s+class\s+\w+/, 'public class Main');
  }

  let response;
  try {
    response = await fetchWithTimeout(
      `${config.compilerApiUrl}/submissions?base64_encoded=true&wait=true`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          language_id: languageId,
          source_code: toBase64(preparedCode),
          stdin: toBase64(stdin),
          cpu_time_limit: cpuTimeLimit,
        }),
      },
      timeoutMs
    );
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Judge0 request timed out after ${timeoutMs}ms`);
    }
    throw new Error(`Judge0 unreachable: ${err.message}`);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Judge0 API error (${response.status}): ${errText.slice(0, 200)}`);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new Error(`Judge0 returned invalid JSON: ${err.message}`);
  }

  // Poll briefly if Judge0 returned In Queue (1) or Processing (2)
  if (data?.token && data?.status?.id <= 2) {
    for (let attempt = 0; attempt < 5; attempt++) {
      await new Promise((r) => setTimeout(r, 800));
      try {
        const pollRes = await fetchWithTimeout(
          `${config.compilerApiUrl}/submissions/${data.token}?base64_encoded=true`,
          { method: 'GET', headers },
          timeoutMs
        );
        if (pollRes.ok) {
          const pollData = await pollRes.json();
          data = pollData;
          if (data?.status?.id > 2) break;
        }
      } catch {
        break;
      }
    }
  }

  const stdout = fromBase64(data.stdout);
  const rawStderr = fromBase64(data.stderr);
  const compileOutput = fromBase64(data.compile_output);
  const message = fromBase64(data.message);
  const statusId = data.status?.id;

  const status =
    statusId <= 2
      ? 'Time Limit Exceeded'
      : mapJudge0Status(statusId, rawStderr, compileOutput);

  const combinedStderr = [compileOutput, rawStderr, status !== 'Accepted' ? message : '']
    .filter((s) => s && s.trim())
    .join('\n')
    .trim();

  const runtimeMs = data.time != null ? Math.round(parseFloat(data.time) * 1000) : 0;
  const memoryKb = data.memory != null ? Number(data.memory) : 0;

  return {
    stdout,
    stderr: combinedStderr,
    runtime: formatRuntime(runtimeMs),
    runtimeMs,
    memory: formatMemory(memoryKb),
    memoryKb,
    status,
  };
}

async function executeViaPiston({ language, code, stdin = '', timeLimitMs = 5000 }) {
  validateRemoteUrl(config.compilerApiUrl);

  const runtimeCfg = PISTON_RUNTIMES[language];
  const timeoutMs = Math.max(config.compilerTimeoutMs, timeLimitMs + 5000);
  const headers = { 'Content-Type': 'application/json' };
  if (config.compilerApiKey) {
    headers['Authorization'] = config.compilerApiKey;
  }

  const startedAt = Date.now();
  let response;
  try {
    response = await fetchWithTimeout(
      `${config.compilerApiUrl}/execute`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          language: runtimeCfg.language,
          version: runtimeCfg.version,
          files: [{ name: runtimeCfg.filename, content: code }],
          stdin,
          run_timeout: Math.min(10000, Math.max(1000, timeLimitMs)),
        }),
      },
      timeoutMs
    );
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`Piston request timed out after ${timeoutMs}ms`);
    }
    throw new Error(`Piston API unreachable: ${err.message}`);
  }

  const elapsedMs = Date.now() - startedAt;

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Piston API error (${response.status}): ${errText.slice(0, 200)}`);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new Error(`Piston returned invalid JSON: ${err.message}`);
  }

  const compile = data.compile || {};
  const run = data.run || {};

  if (compile.code && compile.code !== 0) {
    return {
      stdout: compile.stdout || '',
      stderr: (compile.stderr || compile.output || 'Compilation failed').trim(),
      runtime: formatRuntime(elapsedMs),
      runtimeMs: elapsedMs,
      memory: '0.0 MB',
      memoryKb: 0,
      status: 'Compilation Error',
    };
  }

  let status = 'Accepted';
  if (run.signal === 'SIGKILL' || /timed? out/i.test(run.stderr || '')) {
    status = 'Time Limit Exceeded';
  } else if (run.code && run.code !== 0) {
    status = 'Runtime Error';
  }

  return {
    stdout: run.stdout || '',
    stderr: (run.stderr || '').trim(),
    runtime: formatRuntime(elapsedMs),
    runtimeMs: elapsedMs,
    memory: '0.0 MB',
    memoryKb: 0,
    status,
  };
}

function runSubprocess(command, args, { cwd, stdin = '', timeoutMs = 5000 }) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;

    const finish = (code, spawnErr) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const elapsedMs = Date.now() - startedAt;
      resolve({
        code,
        stdout,
        stderr: spawnErr ? `${stderr}\n${spawnErr.message}`.trim() : stderr,
        timedOut,
        elapsedMs,
        spawnErr: spawnErr || null,
      });
    };

    let child;
    try {
      child = spawn(command, args, { cwd, windowsHide: true });
    } catch (err) {
      finish(1, err);
      return;
    }

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGKILL');
      } catch {
        // Ignore kill error
      }
      finish(-1, null);
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      if (stdout.length < MAX_OUTPUT_BYTES) {
        stdout += chunk.toString('utf8');
      }
    });

    child.stderr.on('data', (chunk) => {
      if (stderr.length < MAX_OUTPUT_BYTES) {
        stderr += chunk.toString('utf8');
      }
    });

    child.on('error', (err) => finish(1, err));
    child.on('close', (code) => finish(code ?? 0, null));

    if (child.stdin) {
      child.stdin.on('error', () => {});
      if (stdin) child.stdin.write(stdin);
      child.stdin.end();
    }
  });
}

async function executeLocally({ language, code, stdin = '', timeLimitMs = 5000 }) {
  // Always use OS temp dir (outside server/) so node --watch never restarts on file writes
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'edgecases-run-'));
  const execTimeout = Math.min(10000, Math.max(3000, timeLimitMs + 1500));

  try {
    if (language === 'python') {
      const file = path.join(workDir, 'main.py');
      await fs.writeFile(file, code, 'utf8');
      let res = await runSubprocess('python', [file], { cwd: workDir, stdin, timeoutMs: execTimeout });
      if (res.spawnErr?.code === 'ENOENT') {
        res = await runSubprocess('python3', [file], { cwd: workDir, stdin, timeoutMs: execTimeout });
      }
      const status = res.timedOut
        ? 'Time Limit Exceeded'
        : res.code !== 0 || res.spawnErr
        ? 'Runtime Error'
        : 'Accepted';
      return {
        stdout: res.stdout,
        stderr: res.stderr.trim(),
        runtime: formatRuntime(res.elapsedMs),
        runtimeMs: res.elapsedMs,
        memory: '12.0 MB',
        memoryKb: 12288,
        status,
      };
    }

    if (language === 'javascript') {
      const file = path.join(workDir, 'main.cjs');
      await fs.writeFile(file, code, 'utf8');
      const res = await runSubprocess(process.execPath, [file], {
        cwd: workDir,
        stdin,
        timeoutMs: execTimeout,
      });
      const status = res.timedOut
        ? 'Time Limit Exceeded'
        : res.code !== 0 || res.spawnErr
        ? 'Runtime Error'
        : 'Accepted';
      return {
        stdout: res.stdout,
        stderr: res.stderr.trim(),
        runtime: formatRuntime(res.elapsedMs),
        runtimeMs: res.elapsedMs,
        memory: '16.0 MB',
        memoryKb: 16384,
        status,
      };
    }

    if (language === 'cpp') {
      const srcFile = path.join(workDir, 'main.cpp');
      const binFile = path.join(workDir, process.platform === 'win32' ? 'main.exe' : 'main');
      await fs.writeFile(srcFile, code, 'utf8');

      let compileRes = await runSubprocess(
        'g++',
        ['-std=c++17', '-O2', srcFile, '-o', binFile],
        { cwd: workDir, timeoutMs: 12000 }
      );
      if (compileRes.code !== 0 && /unrecognized command line option.*-std=c\+\+17/i.test(compileRes.stderr)) {
        compileRes = await runSubprocess(
          'g++',
          ['-std=c++14', '-O2', srcFile, '-o', binFile],
          { cwd: workDir, timeoutMs: 12000 }
        );
      }
      if (compileRes.spawnErr || compileRes.code !== 0) {
        return {
          stdout: '',
          stderr: (compileRes.stderr || 'C++ compilation failed').trim(),
          runtime: formatRuntime(compileRes.elapsedMs),
          runtimeMs: compileRes.elapsedMs,
          memory: '0.0 MB',
          memoryKb: 0,
          status: compileRes.spawnErr?.code === 'ENOENT' ? 'Runtime Error' : 'Compilation Error',
        };
      }

      const runRes = await runSubprocess(binFile, [], {
        cwd: workDir,
        stdin,
        timeoutMs: execTimeout,
      });
      const status = runRes.timedOut
        ? 'Time Limit Exceeded'
        : runRes.code !== 0 || runRes.spawnErr
        ? 'Runtime Error'
        : 'Accepted';
      return {
        stdout: runRes.stdout,
        stderr: runRes.stderr.trim(),
        runtime: formatRuntime(runRes.elapsedMs),
        runtimeMs: runRes.elapsedMs,
        memory: '4.0 MB',
        memoryKb: 4096,
        status,
      };
    }

    if (language === 'java') {
      let preparedCode = code;
      if (!/\bclass\s+Main\b/.test(preparedCode)) {
        preparedCode = preparedCode.replace(/\bpublic\s+class\s+\w+/, 'public class Main');
      }
      const srcFile = path.join(workDir, 'Main.java');
      await fs.writeFile(srcFile, preparedCode, 'utf8');

      const compileRes = await runSubprocess('javac', [srcFile], {
        cwd: workDir,
        timeoutMs: 12000,
      });
      if (compileRes.spawnErr || compileRes.code !== 0) {
        return {
          stdout: '',
          stderr: (compileRes.stderr || 'Java compilation failed').trim(),
          runtime: formatRuntime(compileRes.elapsedMs),
          runtimeMs: compileRes.elapsedMs,
          memory: '0.0 MB',
          memoryKb: 0,
          status: compileRes.spawnErr?.code === 'ENOENT' ? 'Runtime Error' : 'Compilation Error',
        };
      }

      const runRes = await runSubprocess('java', ['-cp', workDir, 'Main'], {
        cwd: workDir,
        stdin,
        timeoutMs: execTimeout,
      });
      const status = runRes.timedOut
        ? 'Time Limit Exceeded'
        : runRes.code !== 0 || runRes.spawnErr
        ? 'Runtime Error'
        : 'Accepted';
      return {
        stdout: runRes.stdout,
        stderr: runRes.stderr.trim(),
        runtime: formatRuntime(runRes.elapsedMs),
        runtimeMs: runRes.elapsedMs,
        memory: '24.0 MB',
        memoryKb: 24576,
        status,
      };
    }

    return {
      stdout: '',
      stderr: `Unsupported language: ${language}`,
      runtime: '0 ms',
      runtimeMs: 0,
      memory: '0.0 MB',
      memoryKb: 0,
      status: 'Runtime Error',
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Execute arbitrary source code in a sandboxed remote compiler, with automatic
 * local subprocess fallback if the remote compiler API is unreachable or fails.
 * Never crashes the server.
 * @param {{ language: string, code: string, stdin?: string, timeLimitMs?: number }} params
 * @returns {Promise<{ stdout: string, stderr: string, runtime: string, runtimeMs: number, memory: string, memoryKb: number, status: string }>}
 */
export async function executeCode({ language, code, stdin = '', timeLimitMs = 5000 }) {
  const normalizedLang = normalizeLanguage(language);
  if (!code || typeof code !== 'string' || !code.trim()) {
    throw new HttpError(400, 'Code cannot be empty.');
  }

  if (config.compilerProvider !== 'local') {
    try {
      if (config.compilerProvider === 'piston') {
        return await executeViaPiston({ language: normalizedLang, code, stdin, timeLimitMs });
      }
      return await executeViaJudge0({ language: normalizedLang, code, stdin, timeLimitMs });
    } catch (remoteErr) {
      console.warn(
        `[compiler] Remote ${config.compilerProvider} failed (${remoteErr.message}); falling back to local runner.`
      );
    }
  }

  try {
    return await executeLocally({ language: normalizedLang, code, stdin, timeLimitMs });
  } catch (localErr) {
    console.error('[compiler] Local fallback failed:', localErr);
    return {
      stdout: '',
      stderr: localErr?.message || 'Execution failed.',
      runtime: '0 ms',
      runtimeMs: 0,
      memory: '0.0 MB',
      memoryKb: 0,
      status: 'Runtime Error',
    };
  }
}
