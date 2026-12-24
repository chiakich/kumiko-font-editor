export interface GitHubSyncTarget {
  owner: string
  repo: string
  ref: string
  commitSha: string | null
  syncedAt: number
}

export type GlyphSyncStatus =
  | 'unchanged'
  | 'localModified'
  | 'localDeleted'
  | 'remoteModified'
  | 'remoteAdded'
  | 'remoteDeleted'
  | 'conflict'

export interface GlyphSyncEntry {
  // Font-level files (fontinfo.plist, features.fea…) carry no glyph name.
  kind: 'glyph' | 'font'
  // Null when only the remote knows this file (remoteAdded).
  glyphName: string | null
  fileName: string
  path: string
  status: GlyphSyncStatus
  baselineSha: string | null
  remoteSha: string | null
  // See EntitySyncEntry.keptDrawing.
  keptDrawing?: 'ours' | 'theirs'
  // See EntitySyncEntry.substitute.
  substitute?: string
  // See EntitySyncEntry.renamedFrom.
  renamedFrom?: string
  // See EntitySyncEntry.upstreamName.
  upstreamName?: string
  formerName?: string
  // See EntitySyncEntry.movedTo.
  movedTo?: string
}

export type SyncConflictSide = 'changed' | 'renamed' | 'deleted'

export interface SyncConflict {
  key: string
  // Everything the one choice applies to.
  paths: string[]
  // Glyphs that swapped files are decided together. Empty for a font file.
  glyphNames: string[]
  here: SyncConflictSide
  upstream: SyncConflictSide
  formerName?: string
  upstreamName?: string
  // Left empty where there is one master, or no telling who changed what.
  masters: {
    name: string
    isChangedHere: boolean
    isChangedUpstream: boolean
  }[]
  // Some files of the glyph changed on one side only, and are kept either way.
  isPartial: boolean
  // A new glyph of theirs that looks just like the one they deleted.
  mayBeCalled?: string
  // Choices that leave masters whose outlines do not match.
  breaksInterpolation?: SyncConflictResolution[]
}

export interface ProjectSyncReport {
  target: { owner: string; repo: string; ref: string }
  remoteHeadSha: string
  remoteTreeTruncated: boolean
  entries: GlyphSyncEntry[]
  conflicts: GlyphSyncEntry[]
  // The same conflicts, one per decision of the user.
  conflictGroups?: SyncConflict[]
  remoteChanges: GlyphSyncEntry[]
  localChanges: GlyphSyncEntry[]
  isUpToDate: boolean
  // Every unsent glyph this report took into account.
  unsentGlyphIds?: string[]
}

export type SyncConflictResolution = 'keepLocal' | 'takeRemote'

export interface RemoteTreeSnapshot {
  commitSha: string
  truncated: boolean
  blobShaByPath: Map<string, string>
}
