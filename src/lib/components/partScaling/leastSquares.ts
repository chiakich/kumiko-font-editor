export class LeastSquares {
  private readonly size: number
  private readonly matrix: Float64Array
  private readonly right: Float64Array

  constructor(size: number) {
    this.size = size
    this.matrix = new Float64Array(size * size)
    this.right = new Float64Array(size)
  }

  add(columns: number[], factors: number[], target: number, weight: number) {
    for (let row = 0; row < columns.length; row += 1) {
      const scaled = factors[row]! * weight
      const offset = columns[row]! * this.size
      this.right[columns[row]!]! += scaled * target
      for (let column = 0; column < columns.length; column += 1) {
        this.matrix[offset + columns[column]!]! += scaled * factors[column]!
      }
    }
  }

  // Cholesky, skipping the zeros left of each row's first entry.
  solve() {
    const { size, matrix, right } = this
    const first = new Int32Array(size)
    for (let row = 0; row < size; row += 1) {
      let column = 0
      while (column < row && matrix[row * size + column] === 0) {
        column += 1
      }
      first[row] = column
      for (; column <= row; column += 1) {
        let sum = matrix[row * size + column]!
        for (
          let inner = Math.max(first[row]!, first[column]!);
          inner < column;
          inner += 1
        ) {
          sum -= matrix[row * size + inner]! * matrix[column * size + inner]!
        }
        matrix[row * size + column] =
          column === row
            ? Math.sqrt(Math.max(sum, 1e-12))
            : sum / matrix[column * size + column]!
      }
    }
    const result = Float64Array.from(right)
    for (let row = 0; row < size; row += 1) {
      let sum = result[row]!
      for (let column = first[row]!; column < row; column += 1) {
        sum -= matrix[row * size + column]! * result[column]!
      }
      result[row] = sum / matrix[row * size + row]!
    }
    for (let row = size - 1; row >= 0; row -= 1) {
      const value = result[row]! / matrix[row * size + row]!
      result[row] = value
      for (let column = first[row]!; column < row; column += 1) {
        result[column]! -= matrix[row * size + column]! * value
      }
    }
    return result
  }
}
