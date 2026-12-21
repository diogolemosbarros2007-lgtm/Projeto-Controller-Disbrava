let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!audioCtx) {
    audioCtx = new AudioCtx();
  }
  if (audioCtx.state === 'suspended') {
    void audioCtx.resume();
  }
  return audioCtx;
}

function playTone(
  freq: number,
  durationMs: number,
  delayMs = 0,
  type: OscillatorType = 'sine',
  gainPeak = 0.18
): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const start = ctx.currentTime + delayMs / 1000;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    gain.gain.setValueAtTime(0.001, start);
    gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, start + durationMs / 1000);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(start);
    osc.stop(start + durationMs / 1000 + 0.02);
  } catch {
    // Ignore restricted AudioContext errors
  }
}

export type AuditAudioKind = 'ok' | 'wrong_unit' | 'not_found' | 'duplicate';

export function playAuditFeedback(kind: AuditAudioKind): void {
  if (kind === 'ok') {
    // Crisp ascending chime
    playTone(920, 85, 0, 'sine', 0.16);
    playTone(1380, 120, 90, 'sine', 0.16);
    navigator.vibrate?.(55);
  } else if (kind === 'wrong_unit') {
    // Distinct double amber alert
    playTone(680, 130, 0, 'triangle', 0.22);
    playTone(510, 170, 160, 'triangle', 0.22);
    navigator.vibrate?.([90, 60, 90]);
  } else if (kind === 'not_found') {
    // Deep low error tone
    playTone(290, 200, 0, 'sawtooth', 0.18);
    playTone(210, 260, 220, 'sawtooth', 0.18);
    navigator.vibrate?.([150, 70, 150]);
  } else {
    // Neutral duplicate double blip
    playTone(740, 70, 0, 'sine', 0.14);
    playTone(740, 70, 100, 'sine', 0.14);
    navigator.vibrate?.([35, 50, 35]);
  }
}
