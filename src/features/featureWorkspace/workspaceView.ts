export type FeatureWorkspaceView =
  | { kind: 'home' }
  | { kind: 'index' }
  | { kind: 'feature'; featureId: string }
  | { kind: 'kern'; orientation?: 'horizontal' | 'vertical' }
  | { kind: 'classes' }
