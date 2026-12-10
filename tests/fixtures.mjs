// These functions are passed to Chromium as JavaScript. They create all audio in memory.
export function installFixtures() {
  const samplesPerSecond = 48000;
  const channels = 2;
  function wav(name = 'test tone.wav', seconds = 1.5) {
    const frames = Math.round(seconds * samplesPerSecond);
    const bytes = new ArrayBuffer(44 + frames * channels * 2);
    const view = new DataView(bytes);
    const text = (at, string) => {
      for (let i = 0; i < string.length; i++) view.setUint8(at + i, string.charCodeAt(i));
    };
    text(0, 'RIFF'); view.setUint32(4, bytes.byteLength - 8, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, channels, true);
    view.setUint32(24, samplesPerSecond, true); view.setUint32(28, samplesPerSecond * 4, true);
    view.setUint16(32, 4, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, bytes.byteLength - 44, true);
    const pcm = new Int16Array(bytes, 44);
    const cycle = new Int16Array(96);
    for (let i = 0; i < 48; i++) cycle[i * 2] = cycle[i * 2 + 1] = Math.round(8192 * Math.sin(Math.PI * i / 24));
    for (let i = 0; i < pcm.length; i += cycle.length) pcm.set(cycle.subarray(0, Math.min(cycle.length, pcm.length - i)), i);
    return new File([bytes], name, { type: 'audio/wav' });
  }
  async function base64(blob) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',')[1]);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });
  }
  function fileFromBase64(data, name, type = '') {
    return new File([Uint8Array.from(atob(data), x => x.charCodeAt(0))], name, { type });
  }
  globalThis.audioQA = { wav, base64, fileFromBase64 };
}
