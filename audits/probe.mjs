import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execFileAsync = promisify(execFile);
const TIMEOUT_SECONDS = Number.parseInt(process.env.LINK_CHECK_TIMEOUT ?? '20', 10);
export function classifyLink(status, softFail) {
  if (status >= 200 && status < 400) return 'alive';
  if (status === 404 || status === 410) return 'dead';
  if (softFail && (softFail.statuses ?? [401, 403, 405, 429, 999]).includes(status)) return 'restricted';
  return 'unverified';
}
// Unverified links lack evidence of availability, so they must not let the run pass.
export const isFailingLink = (classification) => classification === 'dead' || classification === 'unverified';

export const probe = async (url) => {
  const args = [
    "--silent",
    "--show-error",
    "--location",
    "--max-time",
    String(TIMEOUT_SECONDS),
    "--retry",
    "1",
    "--user-agent",
    "Mozilla/5.0 (compatible; system-design-space link check)",
    "--output",
    "/dev/null",
    "--write-out",
    "%{http_code}",
    url,
  ];

  async function request(flags) {
    try {
      const { stdout } = await execFileAsync("curl", [...flags, ...args], { timeout: (TIMEOUT_SECONDS + 5) * 1000 });
      return { status: Number.parseInt(stdout.trim(), 10) || 0 };
    } catch (error) {
      return { status: 0, error: String(error.stderr || error.code || error.name).trim().slice(0, 120) };
    }
  }
  const head = await request(["--head"]);
  if (classifyLink(head.status) === 'alive') return { url, ...head };
  // A failed HEAD (including transport errors) does not establish that a GET fails.
  return { url, ...await request([]) };
};
