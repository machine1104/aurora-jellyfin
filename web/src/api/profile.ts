/**
 * Builds the Jellyfin DeviceProfile for the current host, so the server
 * only transcodes what this TV really cannot play.
 */
import { isAndroid, isWebOS, native } from '../platform'

interface Caps { video: string[]; audio: string[]; containers: string[]; hls: boolean }

function browserCaps(): Caps {
  const v = document.createElement('video')
  const can = (t: string) => !!v.canPlayType(t).replace(/no/, '')
  const video: string[] = []
  const audio: string[] = []
  if (can('video/mp4; codecs="avc1.640029"')) video.push('h264')
  if (isWebOS || can('video/mp4; codecs="hvc1.1.6.L120.90"') || can('video/mp4; codecs="hev1.1.6.L120.90"')) video.push('hevc')
  if (can('video/webm; codecs="vp9"')) video.push('vp9')
  if (can('video/mp4; codecs="av01.0.08M.08"')) video.push('av1')
  if (can('audio/mp4; codecs="mp4a.40.2"')) audio.push('aac')
  if (can('audio/mpeg')) audio.push('mp3')
  if (can('audio/webm; codecs="opus"')) audio.push('opus')
  if (can('audio/flac')) audio.push('flac')
  if (isWebOS || can('audio/mp4; codecs="ac-3"')) audio.push('ac3')
  if (isWebOS || can('audio/mp4; codecs="ec-3"')) audio.push('eac3')
  const containers = ['mp4', 'm4v', 'mov', 'webm']
  if (isWebOS) containers.push('mkv', 'ts', 'mpegts', 'avi')
  // Chromium plays MKV with web codecs even though canPlayType says no.
  else if ((window as any).chrome) containers.push('mkv')
  const hls = isWebOS || can('application/vnd.apple.mpegurl') || typeof (window as any).MediaSource !== 'undefined'
  return { video, audio, containers, hls }
}

function androidCaps(): Caps {
  let c: { video: string[]; audio: string[] } = { video: ['h264'], audio: ['aac', 'mp3'] }
  try { c = JSON.parse(native!.codecs()) } catch { /* defaults */ }
  return {
    video: c.video,
    audio: c.audio.concat(['aac', 'mp3', 'opus', 'flac', 'vorbis']).filter((x, i, a) => a.indexOf(x) === i),
    containers: ['mkv', 'mp4', 'm4v', 'mov', 'webm', 'ts', 'mpegts', 'avi', 'flv'],
    hls: true,
  }
}

export function deviceProfile() {
  const caps = isAndroid ? androidCaps() : browserCaps()
  const videoCodecs = caps.video.join(',')
  const audioCodecs = caps.audio.join(',')
  const transVideo = caps.video.includes('hevc') && isAndroid ? 'hevc,h264' : 'h264'
  const transAudio = ['aac', 'ac3', 'eac3'].filter((a) => caps.audio.includes(a)).join(',') || 'aac'

  const textSubs = ['srt', 'subrip', 'vtt', 'webvtt', 'ass', 'ssa']
  const subtitleProfiles = isAndroid
    ? [
        ...textSubs.map((f) => ({ Format: f, Method: 'Embed' })),
        ...['pgssub', 'dvdsub', 'dvbsub'].map((f) => ({ Format: f, Method: 'Embed' })),
        ...['srt', 'subrip', 'vtt', 'webvtt', 'ass', 'ssa'].map((f) => ({ Format: f, Method: 'External' })),
      ]
    : [
        { Format: 'vtt', Method: 'External' },
        { Format: 'webvtt', Method: 'External' },
        ...['srt', 'subrip', 'ass', 'ssa'].map((f) => ({ Format: f, Method: 'External' })),
      ]

  return {
    Name: 'Aurora',
    MaxStreamingBitrate: 120_000_000,
    MaxStaticBitrate: 120_000_000,
    MusicStreamingTranscodingBitrate: 384_000,
    DirectPlayProfiles: [
      { Container: caps.containers.join(','), Type: 'Video', VideoCodec: videoCodecs, AudioCodec: audioCodecs },
      { Container: 'mp3,aac,m4a,flac,opus,ogg,webm', Type: 'Audio' },
    ],
    TranscodingProfiles: [
      caps.hls
        ? { Container: isAndroid ? 'mp4' : 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: transVideo, AudioCodec: transAudio,
            Context: 'Streaming', MaxAudioChannels: '6', MinSegments: 1, BreakOnNonKeyFrames: true }
        : { Container: 'mp4', Type: 'Video', Protocol: 'http', VideoCodec: 'h264', AudioCodec: 'aac', Context: 'Streaming' },
      { Container: 'aac', Type: 'Audio', Protocol: 'http', AudioCodec: 'aac', Context: 'Streaming' },
    ],
    ContainerProfiles: [],
    CodecProfiles: [],
    SubtitleProfiles: subtitleProfiles,
  }
}

/** Reduced download: one H.264 + stereo AAC version, in pieces, that any tablet plays. */
export function downloadProfile(width: number, bitrate: number) {
  return {
    Name: 'Aurora download',
    MaxStreamingBitrate: bitrate + 192_000,
    MaxStaticBitrate: bitrate + 192_000,
    DirectPlayProfiles: [],
    TranscodingProfiles: [
      { Container: 'ts', Type: 'Video', Protocol: 'hls', VideoCodec: 'h264', AudioCodec: 'aac', Context: 'Streaming', MaxAudioChannels: '2', MinSegments: 1, BreakOnNonKeyFrames: false },
    ],
    ContainerProfiles: [],
    CodecProfiles: [
      { Type: 'Video', Codec: 'h264', Conditions: [
        { Condition: 'LessThanEqual', Property: 'Width', Value: String(width), IsRequired: false },
        { Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false },
      ] },
    ],
    SubtitleProfiles: ['srt', 'subrip', 'vtt', 'ass', 'ssa'].map((f) => ({ Format: f, Method: 'External' })),
  }
}
