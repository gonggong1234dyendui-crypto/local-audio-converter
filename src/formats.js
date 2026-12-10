const standard = [8000, 11025, 12000, 16000, 22050, 24000, 32000, 44100, 48000, 88200, 96000];
const pcm = [...standard, 176400, 192000];
const commonBitrates = [64, 96, 128, 160, 192, 256, 320];
// One shared profile can be applied to mixed mono/stereo batches. At 32 kHz
// the AAC LC limit for a mono stream is 192 kbps (6 bits per sample).
const aacRates = [32000, 44100, 48000, 88200, 96000];
const aacBitrates = [64, 96, 128, 160, 192];

function format(id, label, ext, codec, muxer, mime, rates, bitrates = [], defaultBitrate = 0) {
  return { id, label, ext, codec, muxer, mime, rates, bitrates, defaultBitrate,
    bitrate: bitrates.length > 0, lossless: bitrates.length === 0 };
}

export const FORMATS = [
  format('mp3', 'MP3', 'mp3', 'libmp3lame', 'mp3', 'audio/mpeg', [32000, 44100, 48000], commonBitrates, 192),
  format('m4a', 'M4A (AAC)', 'm4a', 'aac', 'ipod', 'audio/mp4', aacRates, aacBitrates, 192),
  format('aac', 'AAC (ADTS)', 'aac', 'aac', 'adts', 'audio/aac', aacRates, aacBitrates, 192),
  format('alac', 'M4A (ALAC)', 'm4a', 'alac', 'ipod', 'audio/mp4', pcm),
  format('wav', 'WAV', 'wav', 'pcm_s16le', 'wav', 'audio/wav', pcm),
  format('flac', 'FLAC', 'flac', 'flac', 'flac', 'audio/flac', pcm),
  format('ogg', 'Ogg Vorbis', 'ogg', 'libvorbis', 'ogg', 'audio/ogg', [44100, 48000], [80, 96, 128, 160], 128),
  format('opus', 'Opus', 'opus', 'libopus', 'opus', 'audio/ogg; codecs=opus', [8000, 12000, 16000, 24000, 48000], [32, 48, 64, 96, 128, 160, 192], 128),
  format('aiff', 'AIFF', 'aiff', 'pcm_s16be', 'aiff', 'audio/aiff', pcm),
  format('wma', 'WMA', 'wma', 'wmav2', 'asf', 'audio/x-ms-wma', [32000, 44100, 48000], [64, 96, 128, 160, 192], 128)
];
