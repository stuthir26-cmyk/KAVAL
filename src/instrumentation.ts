// Live mode only (KAVAL_LIVE=true, inside the cluster): start the change watcher and
// resume unfinished incidents when the server starts. Replay mode and Vercel skip this.
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.KAVAL_LIVE === "true") {
    const { startLiveLoop } = await import("./lib/live/incidents");
    await startLiveLoop();
  }
}
