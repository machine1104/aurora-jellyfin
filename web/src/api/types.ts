export type ItemType =
  | 'Movie' | 'Series' | 'Season' | 'Episode' | 'BoxSet' | 'CollectionFolder'
  | 'Folder' | 'Video' | 'MusicAlbum' | 'Audio' | 'Person' | string

export interface UserData {
  PlaybackPositionTicks?: number
  PlayedPercentage?: number
  Played?: boolean
  IsFavorite?: boolean
  UnplayedItemCount?: number
  LastPlayedDate?: string
}

export interface MediaStream {
  Type: 'Video' | 'Audio' | 'Subtitle' | string
  Index: number
  Codec?: string
  Language?: string
  DisplayTitle?: string
  Title?: string
  IsDefault?: boolean
  IsForced?: boolean
  IsHearingImpaired?: boolean
  IsExternal?: boolean
  IsTextSubtitleStream?: boolean
  DeliveryMethod?: 'Encode' | 'Embed' | 'External' | 'Hls' | string
  DeliveryUrl?: string
  Width?: number
  Height?: number
  VideoRange?: string
  VideoRangeType?: string
  Channels?: number
}

export interface MediaSource {
  Id: string
  Container?: string
  Size?: number
  Bitrate?: number
  Path?: string
  SupportsDirectPlay?: boolean
  SupportsDirectStream?: boolean
  SupportsTranscoding?: boolean
  TranscodingUrl?: string
  RunTimeTicks?: number
  MediaStreams?: MediaStream[]
  DefaultAudioStreamIndex?: number
  DefaultSubtitleStreamIndex?: number
  ETag?: string
}

export interface PersonInfo { Id: string; Name: string; Role?: string; Type?: string; PrimaryImageTag?: string }

export interface Item {
  Id: string
  Name: string
  Type: ItemType
  CollectionType?: string
  Overview?: string
  ProductionYear?: number
  PremiereDate?: string
  RunTimeTicks?: number
  OfficialRating?: string
  CommunityRating?: number
  CriticRating?: number
  Genres?: string[]
  Taglines?: string[]
  SeriesId?: string
  SeriesName?: string
  SeasonId?: string
  SeasonName?: string
  ParentIndexNumber?: number
  IndexNumber?: number
  ChildCount?: number
  ImageTags?: Record<string, string>
  BackdropImageTags?: string[]
  ParentBackdropItemId?: string
  ParentBackdropImageTags?: string[]
  ParentThumbItemId?: string
  ParentThumbImageTag?: string
  ParentLogoItemId?: string
  ParentLogoImageTag?: string
  SeriesPrimaryImageTag?: string
  PrimaryImageAspectRatio?: number
  UserData?: UserData
  People?: PersonInfo[]
  MediaSources?: MediaSource[]
  MediaStreams?: MediaStream[]
  Status?: string
  EndDate?: string
  CanDelete?: boolean
  CanDownload?: boolean
  Studios?: { Name: string; Id?: string }[]
  Chapters?: { StartPositionTicks: number; Name?: string }[]
  Trickplay?: Record<string, Record<string, { Width: number; Height: number; TileWidth: number; TileHeight: number; ThumbnailCount: number; Interval: number }>>
}

export interface ItemsResult { Items: Item[]; TotalRecordCount: number; StartIndex?: number }

export interface PlaybackInfo { MediaSources: MediaSource[]; PlaySessionId: string; ErrorCode?: string }

export interface MediaSegment { Id: string; ItemId: string; Type: 'Intro' | 'Outro' | 'Recap' | 'Preview' | 'Commercial' | string; StartTicks: number; EndTicks: number }

export interface Session { server: string; userId: string; userName: string; token: string; serverName?: string }
