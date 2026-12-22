import { makeBytes, writeUint16 } from './binaryTableFixtures'

const words = (values: number[]) =>
  makeBytes(values.length * 2, (view) =>
    values.forEach((value, index) =>
      writeUint16(view, index * 2, value & 0xffff)
    )
  )

// Glyphs 1-3 are A, B and C. Only A and B are covered, C is in class 1 anyway,
// and class 0 is written out for B.
export const makePairClassSubtable = () =>
  words([
    2,
    24, // coverage
    0x0004,
    0,
    32, // left classes
    44, // right classes
    2,
    2,
    0,
    0,
    0,
    -80,
    // coverage of A and B
    1,
    2,
    1,
    2,
    // A = 1, B = 0, C = 1
    1,
    1,
    3,
    1,
    0,
    1,
    // A = 0, B = 1, C = 0
    1,
    1,
    3,
    0,
    1,
    0,
  ])

// A B 0, A C -30
export const makePairWithZeroSubtable = () =>
  words([1, 12, 0x0004, 0, 1, 18, 1, 1, 1, 2, 2, 0, 3, -30])
