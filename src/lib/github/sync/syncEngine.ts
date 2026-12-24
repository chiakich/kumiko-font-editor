import { resolveKumikoSyncTarget } from '@/lib/github/sync/kumikoUfoSync'
import type {
  ProjectSyncReport,
  SyncConflictResolution,
} from '@/lib/github/sync/types'
import { loadKumikoProjectRecord } from '@/lib/project/kumikoProjectPersistence'
import { baseTargetForProject, sameGitTarget } from '@/lib/git/collaboration'
import type { EntitySyncStatus } from '@/lib/git/entitySync'
import type { GlyphSyncStatus } from '@/lib/github/sync/types'

type GitSyncReportBuilder =
  (typeof import('@/lib/git/gitSync'))['buildGitSyncReport']

export { resolveKumikoSyncTarget as resolveSyncTarget } from '@/lib/github/sync/kumikoUfoSync'

// The entity statuses map one-to-one onto the report shape the UI already
// renders, so switching transports does not change the conflict UI.
const toGlyphSyncStatus = (status: EntitySyncStatus): GlyphSyncStatus => status

// Presents a git-derived report in the existing ProjectSyncReport shape. The
// merge base replaces the stored per-file baselines, so baselineSha carries the
// base content marker rather than a persisted hash.
const asProjectSyncReport = (
  report: Awaited<ReturnType<GitSyncReportBuilder>>,
  target: { owner: string; repo: string; ref: string }
): ProjectSyncReport => {
  const entries = report.entries.map((entry) => ({
    kind:
      entry.entity.kind === 'glyph' ? ('glyph' as const) : ('font' as const),
    glyphName: entry.entity.kind === 'glyph' ? entry.entity.name : null,
    fileName: entry.path.slice(entry.path.lastIndexOf('/') + 1),
    path: entry.path,
    status: toGlyphSyncStatus(entry.status),
    // The merge base commit is the baseline; a null marks a path the base or
    // the remote simply did not have.
    baselineSha: entry.baseOid === null ? null : report.mergeBaseSha,
    remoteSha: entry.remoteOid === null ? null : report.remoteHeadSha,
  }))

  return {
    target,
    remoteHeadSha: report.remoteHeadSha,
    remoteTreeTruncated: false,
    entries,
    conflicts: entries.filter((entry) => entry.status === 'conflict'),
    remoteChanges: entries.filter(
      (entry) =>
        entry.status === 'remoteModified' ||
        entry.status === 'remoteAdded' ||
        entry.status === 'remoteDeleted'
    ),
    localChanges: entries.filter(
      (entry) =>
        entry.status === 'localModified' || entry.status === 'localDeleted'
    ),
    isUpToDate: report.isUpToDate,
    unsentGlyphIds: report.unsentGlyphIds,
    conflictGroups: report.conflictGroups,
  }
}

export const buildProjectSyncReport = async (input: {
  projectId: string
}): Promise<ProjectSyncReport | null> => {
  const project = await loadKumikoProjectRecord(input.projectId)
  const active = project ? resolveKumikoSyncTarget(project) : null
  const base = project ? baseTargetForProject(project) : null
  const target = base ?? active
  if (!target) {
    return null
  }

  // Run in a worker because fetching and walking a CJK-scale project must not
  // block the editor.
  const { buildGitSyncReportInWorker } =
    await import('@/lib/git/gitSyncWorkerClient')
  const report = await buildGitSyncReportInWorker({
    projectId: input.projectId,
    repo: `${target.owner}/${target.repo}`,
    branch: target.ref,
    ...(active && !sameGitTarget(active, target)
      ? {
          draft: {
            repo: `${active.owner}/${active.repo}`,
            branch: active.ref,
          },
        }
      : {}),
  })
  const [owner = '', repo = ''] = report.comparedWith.repo.split('/')
  return asProjectSyncReport(report, {
    owner,
    repo,
    ref: report.comparedWith.branch,
  })
}

export interface ApplyRemoteResult {
  appliedCount: number
  remainingConflicts: number
}

export const applyRemoteSnapshot = async (input: {
  projectId: string
  report: ProjectSyncReport
  resolutions?: Record<string, SyncConflictResolution>
}): Promise<ApplyRemoteResult> => {
  // A pull parses every remote glif it touches, so it stays in the worker.
  const { applyGitRemoteChangesInWorker } =
    await import('@/lib/git/gitSyncWorkerClient')
  return applyGitRemoteChangesInWorker({
    ...input,
    remoteHeadSha: input.report.remoteHeadSha,
  })
}
