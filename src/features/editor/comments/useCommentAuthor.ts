import { useMemo } from 'react'
import type { GlyphCommentReply } from '@/domain'
import { useGitHubViewerQuery } from '@/lib/github/githubQueries'
import { useStore, type CommentAuthor } from '@/store'

// Follows the sign-in that the GitHub panel already knows about.
export const useCommentAuthor = () => {
  const login = useGitHubViewerQuery(false).data?.login ?? null
  const name = useStore((state) => state.commentName)

  return useMemo(() => {
    const author: CommentAuthor | null = login
      ? { author: login, login }
      : name
        ? { author: name }
        : null
    return {
      author,
      isSignedIn: login !== null,
      isOwn: (item: GlyphCommentReply) =>
        item.login ? item.login === login : name !== '' && item.author === name,
    }
  }, [login, name])
}
