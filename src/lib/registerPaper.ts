import paper from 'paper/dist/paper-core'
import { setPaper } from '@/lib/paperRuntime'

// The screens that edit outlines import this file, so that the store can use
// paper.js without the home page downloading it.
setPaper(paper)
