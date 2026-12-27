// Manually traced against the packaged DW5877 photos. Coordinates are fractions of
// the full image, with y increasing upward. They describe projected shapes only.
const outsideFront = [
  [0.1021, 0.6466], [0.1211, 0.6536], [0.1463, 0.6606], [0.1874, 0.6690], [0.2253, 0.6760],
  [0.2611, 0.6788], [0.3000, 0.6788], [0.3305, 0.6760], [0.3611, 0.6704], [0.3895, 0.6620],
  [0.4116, 0.6508], [0.4305, 0.6381], [0.4463, 0.6199], [0.4579, 0.6129], [0.4716, 0.6087],
  [0.4947, 0.6101], [0.5211, 0.6087], [0.5411, 0.6059], [0.5611, 0.6017], [0.5716, 0.6045],
  [0.5853, 0.6143], [0.6011, 0.6297], [0.6221, 0.6452], [0.6421, 0.6536], [0.6653, 0.6606],
  [0.6947, 0.6648], [0.7232, 0.6648], [0.7526, 0.6648], [0.7821, 0.6606], [0.8137, 0.6550],
  [0.8453, 0.6480], [0.8768, 0.6410], [0.9063, 0.6325], [0.9263, 0.6269], [0.9284, 0.6199],
  [0.9284, 0.5919], [0.9263, 0.5835], [0.9116, 0.5778], [0.8979, 0.5680], [0.8905, 0.5554],
  [0.8853, 0.5372], [0.8811, 0.5063], [0.8779, 0.4755], [0.8705, 0.4376], [0.8621, 0.4053],
  [0.8505, 0.3759], [0.8379, 0.3520], [0.8232, 0.3324], [0.8063, 0.3156], [0.7853, 0.3015],
  [0.7589, 0.2917], [0.7295, 0.2875], [0.7021, 0.2875], [0.6726, 0.2917], [0.6453, 0.3015],
  [0.6253, 0.3156], [0.6074, 0.3324], [0.5926, 0.3548], [0.5811, 0.3815], [0.5726, 0.4067],
  [0.5663, 0.4320], [0.5611, 0.4558], [0.5568, 0.4853], [0.5547, 0.5063], [0.5526, 0.5217],
  [0.5516, 0.5330], [0.5537, 0.5414], [0.5579, 0.5470], [0.5611, 0.5554], [0.5600, 0.5638],
  [0.5537, 0.5708], [0.5432, 0.5750], [0.5253, 0.5778], [0.5053, 0.5792], [0.4895, 0.5764],
  [0.4800, 0.5722], [0.4747, 0.5652], [0.4726, 0.5582], [0.4737, 0.5498], [0.4789, 0.5414],
  [0.4811, 0.5316], [0.4789, 0.5161], [0.4747, 0.4951], [0.4695, 0.4712], [0.4642, 0.4432],
  [0.4579, 0.4137], [0.4484, 0.3815], [0.4368, 0.3548], [0.4232, 0.3366], [0.4042, 0.3198],
  [0.3832, 0.3100], [0.3568, 0.3015], [0.3263, 0.2973], [0.2937, 0.2987], [0.2611, 0.3043],
  [0.2358, 0.3142], [0.2126, 0.3310], [0.1947, 0.3506], [0.1811, 0.3745], [0.1684, 0.4039],
  [0.1589, 0.4362], [0.1526, 0.4684], [0.1474, 0.5007], [0.1432, 0.5288], [0.1389, 0.5512],
  [0.1337, 0.5694], [0.1253, 0.5820], [0.1137, 0.5919], [0.1021, 0.6017], [0.0989, 0.6087],
  [0.0989, 0.6353],
];

// The unobscured near temple extends to the right in the side photograph.
const rightSide = [
  [0.1880, 0.7190], [0.2930, 0.7070], [0.4090, 0.6910], [0.5090, 0.6750], [0.6410, 0.6720],
  [0.7420, 0.6600], [0.7930, 0.6280], [0.8310, 0.5790], [0.8700, 0.5180], [0.9000, 0.4860],
  [0.9140, 0.4780],
];

// In the portrait top photograph, the frame is at the right and the right
// temple appears above the left one. Both traces run from hinge to tip.
const rightTop = [
  [0.8490, 0.6830], [0.8000, 0.6820], [0.7560, 0.6880], [0.6540, 0.6840], [0.5530, 0.6730],
  [0.4470, 0.6600], [0.3580, 0.6450], [0.3000, 0.6230], [0.2540, 0.5960], [0.2130, 0.5690],
];
const leftTop = [
  [0.8650, 0.1780], [0.8200, 0.1740], [0.7800, 0.1690], [0.7000, 0.1700], [0.5900, 0.1760],
  [0.4510, 0.1920], [0.3500, 0.2060], [0.3040, 0.2250], [0.2560, 0.2510], [0.2150, 0.2750],
];

const photos = {
  '06': { imageWidth: 1276, imageHeight: 958 },
  '03': { imageWidth: 1702, imageHeight: 1276 },
  '07': { imageWidth: 1280, imageHeight: 1707 },
};

function traceFor(asset, key, points, orientation) {
  const assetId = 'dw5877-grid-' + key;
  const sourceUrl = '/samples/dw5877/grid-preview-' + key + '.webp';
  const originalUrl = '/samples/dw5877/grid-original-' + key + '.jpg';
  if (asset?.kind !== 'image' || asset.id !== assetId || asset.url !== sourceUrl ||
      (asset.originalUrl && asset.originalUrl !== originalUrl)) return null;
  return { assetId, sourceUrl, ...photos[key], ...orientation, points: points.map(point => [...point]) };
}

export function dw5877ProfileEvidence(project, front) {
  if (project?.id !== 'dw5877-capture' || !Array.isArray(project.assets)) return null;
  const frontOutline = traceFor(front, '06', outsideFront);
  if (!frontOutline) return null;
  const side = project.assets.find(asset => asset.id === 'dw5877-grid-03');
  const top = project.assets.find(asset => asset.id === 'dw5877-grid-07');
  const sideRight = traceFor(side, '03', rightSide);
  const topRight = traceFor(top, '07', rightTop, { inward: -1, tipStart: .63 });
  const topLeft = traceFor(top, '07', leftTop, { inward: 1 });
  const profiles = {};
  if (topLeft) profiles.Left = { top: topLeft };
  if (sideRight || topRight) profiles.Right = {
    ...(sideRight ? { side: sideRight } : {}),
    ...(topRight ? { top: topRight } : {}),
  };
  return { frontOutline, profiles };
}
