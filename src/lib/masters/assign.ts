// The cheapest way to give each row a column of its own (the Hungarian
// method). There must be as many columns as rows, or more.
export const assignRows = (costs: number[][]): number[] => {
  const rows = costs.length
  const columns = costs[0]?.length ?? 0
  const rowPrices = new Array<number>(rows + 1).fill(0)
  const columnPrices = new Array<number>(columns + 1).fill(0)
  const rowOf = new Array<number>(columns + 1).fill(0)
  const cameFrom = new Array<number>(columns + 1).fill(0)
  for (let row = 1; row <= rows; row += 1) {
    rowOf[0] = row
    let column = 0
    const least = new Array<number>(columns + 1).fill(Infinity)
    const isUsed = new Array<boolean>(columns + 1).fill(false)
    do {
      isUsed[column] = true
      const currentRow = rowOf[column]!
      let step = Infinity
      let next = 0
      for (let other = 1; other <= columns; other += 1) {
        if (isUsed[other]) continue
        const cost =
          costs[currentRow - 1]![other - 1]! -
          rowPrices[currentRow]! -
          columnPrices[other]!
        if (cost < least[other]!) {
          least[other] = cost
          cameFrom[other] = column
        }
        if (least[other]! < step) {
          step = least[other]!
          next = other
        }
      }
      for (let other = 0; other <= columns; other += 1) {
        if (isUsed[other]) {
          rowPrices[rowOf[other]!]! += step
          columnPrices[other]! -= step
        } else {
          least[other]! -= step
        }
      }
      column = next
    } while (rowOf[column] !== 0)
    while (column !== 0) {
      const previous = cameFrom[column]!
      rowOf[column] = rowOf[previous]!
      column = previous
    }
  }
  const result = new Array<number>(rows).fill(-1)
  rowOf.forEach((row, column) => {
    if (column > 0 && row > 0) result[row - 1] = column - 1
  })
  return result
}
