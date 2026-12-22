export interface AnchorBehaviorRow {
  id: string
  glyphId: string
  name: string
  x: number
  y: number
  kind: 'base' | 'mark'
  status: AnchorBehaviorStatus[]
}

export type AnchorBehaviorStatus = 'Duplicate' | 'Invalid Input'

export interface AnchorBehaviorDraft {
  id?: string
  glyphId: string
  name: string
  x: number
  y: number
}
