export const gridMethodVersion = 'grid-plane-v1';

function checkedPoint(point) {
  if (!Array.isArray(point) || point.length !== 2 || point.some(value => !Number.isFinite(value) || value < 0 || value > 1)) {
    throw new Error('测点必须位于原图范围内');
  }
  return point;
}

function positiveNumber(value, name) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error(name + '必须大于 0');
  return number;
}

function gridCount(value, name) {
  const number = positiveNumber(value, name);
  if (!Number.isInteger(number) || number > 1000) throw new Error(name + '须为 1–1000 的整数');
  return number;
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
}

function solve(matrix) {
  const rows = matrix.map(row => [...row]);
  for (let column = 0; column < 8; column++) {
    let pivot = column;
    for (let row = column + 1; row < 8; row++) {
      if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    }
    if (Math.abs(rows[pivot][column]) < 1e-12) throw new Error('网格四角无法建立有效平面，请重新选点');
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    const divisor = rows[column][column];
    for (let item = column; item <= 8; item++) rows[column][item] /= divisor;
    for (let row = 0; row < 8; row++) {
      if (row === column) continue;
      const factor = rows[row][column];
      for (let item = column; item <= 8; item++) rows[row][item] -= factor * rows[column][item];
    }
  }
  return rows.map(row => row[8]);
}

export function createGridCalibration(input) {
  const imageWidth = positiveNumber(input.imageWidth, '原图宽度');
  const imageHeight = positiveNumber(input.imageHeight, '原图高度');
  const cellMm = positiveNumber(input.cellMm, '每格尺寸');
  const columns = gridCount(input.columns, '横向格数');
  const rows = gridCount(input.rows, '纵向格数');
  if (!Array.isArray(input.corners) || input.corners.length !== 4) throw new Error('请依次选择网格区域的四个角');
  const corners = input.corners.map(point => [...checkedPoint(point)]);
  for (let index = 0; index < 4; index++) {
    const a = corners[index];
    const b = corners[(index + 1) % 4];
    const c = corners[(index + 2) % 4];
    if (cross(a, b, c) <= 1e-9) throw new Error('请按左上、右上、右下、左下顺序选择凸四边形，角点不能重复或共线');
    if (Math.hypot((b[0] - a[0]) * imageWidth, (b[1] - a[1]) * imageHeight) < 2) {
      throw new Error('选取的网格区域过小，请选择更多完整格子');
    }
  }
  const destination = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const equations = corners.flatMap(([x, y], index) => {
    const [u, v] = destination[index];
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
  });
  const solution = solve(equations);
  const widthMm = columns * cellMm;
  const heightMm = rows * cellMm;
  const H = [
    solution[0] * widthMm, solution[1] * widthMm, solution[2] * widthMm,
    solution[3] * heightMm, solution[4] * heightMm, solution[5] * heightMm,
    solution[6], solution[7], 1,
  ];
  if (!H.every(Number.isFinite)) throw new Error('网格换算失败，请检查角点和格子尺寸');
  return {
    sourceId: input.sourceId, sourceUrl: input.sourceUrl, sourceName: input.sourceName,
    imageWidth, imageHeight, corners, cellMm, columns, rows, H,
    gridInPhoto: input.gridInPhoto === true,
    cellSizeConfirmed: input.cellSizeConfirmed === true,
    planeConfirmed: input.planeConfirmed === true,
    methodVersion: gridMethodVersion,
  };
}

export function gridPointToMm(calibration, point) {
  const [x, y] = checkedPoint(point);
  const H = calibration?.H;
  if (!Array.isArray(H) || H.length !== 9 || !H.every(Number.isFinite)) throw new Error('请先建立网格校准');
  const denominator = H[6] * x + H[7] * y + H[8];
  if (Math.abs(denominator) < 1e-10) throw new Error('测点位于透视换算不稳定区域，请重新拍摄或扩大标定区域');
  const result = [(H[0] * x + H[1] * y + H[2]) / denominator, (H[3] * x + H[4] * y + H[5]) / denominator];
  if (!result.every(Number.isFinite)) throw new Error('测点无法换算，请重新选点');
  return result;
}

export function measureGridPoints(calibration, points, field = 'local') {
  if (!Array.isArray(points) || points.length !== 2) throw new Error('请在同一照片内选择两个待测端点');
  const worldPoints = points.map(point => gridPointToMm(calibration, point));
  const valueMm = Math.hypot(worldPoints[1][0] - worldPoints[0][0], worldPoints[1][1] - worldPoints[0][1]);
  if (valueMm < 1e-8) throw new Error('两个待测端点不能重合');
  const extrapolated = worldPoints.some(([x, y]) => x < -1e-8 || y < -1e-8 || x > calibration.columns * calibration.cellMm + 1e-8 || y > calibration.rows * calibration.cellMm + 1e-8);
  return {
    ...calibration, field, points: points.map(point => [...point]), worldPoints, valueMm,
    extrapolated, unit: 'mm', measurementType: 'two-point-plane-distance',
    status: calibration.planeConfirmed ? 'photo_reference' : 'plane_unconfirmed',
    note: field === 'temple'
      ? '镜腿仅记录两端投影直距，弯曲路径与实体长度需要独立复测'
      : '照片中的网格平面两点直距，须按字段测点和实体尺寸复核',
  };
}

export function sameGridCalibration(record, calibration) {
  if (!record || !calibration || calibration.invalidated || record.methodVersion !== gridMethodVersion || calibration.methodVersion !== gridMethodVersion) return false;
  const identity = ['sourceId', 'sourceUrl', 'imageWidth', 'imageHeight', 'cellMm', 'columns', 'rows'];
  if (identity.some(key => record[key] !== calibration[key])) return false;
  if (!Array.isArray(record.corners) || !Array.isArray(calibration.corners) || record.corners.length !== 4 || calibration.corners.length !== 4) return false;
  return record.corners.every((point, index) => Array.isArray(point) && point.length === 2 && point.every((value, axis) => Number.isFinite(value) && value === calibration.corners[index]?.[axis]));
}
