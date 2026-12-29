"use client";

// One short beep when an incident is created, gets its verdict, or recovers.

import { useEffect, useRef } from "react";
import type { LiveData } from "./LiveView";

let audio: AudioContext | null = null;

export function beep() {
  try {
    audio ??= new AudioContext();
    if (audio.state !== "running") {
      void audio.resume();
      return; // never play it late, on some unrelated click
    }
    const t = audio.currentTime;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = 880;
    volume.gain.setValueAtTime(0, t);
    volume.gain.linearRampToValueAtTime(0.3, t + 0.01);
    volume.gain.setValueAtTime(0.3, t + 0.2);
    volume.gain.linearRampToValueAtTime(0, t + 0.25);
    tone.connect(volume).connect(audio.destination);
    tone.start(t);
    tone.stop(t + 0.25);
  } catch {
    /* no sound device */
  }
}

/** The moments that beep, as "incident:moment" keys. */
export function moments(incidents: LiveData["incidents"]): string[] {
  return incidents.flatMap((i) => [`${i.id}:created`, ...(i.times.verdict_at ? [`${i.id}:verdict`] : []), ...(i.times.recovered_at ? [`${i.id}:recovered`] : [])]);
}

/** Beeps once per new moment. Whatever already happened when the page opened stays silent. */
export function useIncidentBeeps(data: LiveData | null) {
  const heard = useRef<Set<string> | null>(null);
  useEffect(() => {
    // Some browsers allow sound only after the first click or key press on the page.
    const unlock = () => {
      try {
        audio ??= new AudioContext();
        if (audio.state !== "running") void audio.resume();
      } catch {
        /* no sound device */
      }
    };
    unlock();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);
  useEffect(() => {
    if (!data?.live || !data.me) return;
    const now = moments(data.incidents);
    const before = heard.current;
    heard.current = new Set([...(before ?? []), ...now]);
    if (before && now.some((m) => !before.has(m))) beep();
  }, [data]);
}
