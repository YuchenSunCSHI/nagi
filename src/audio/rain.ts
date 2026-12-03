export function makeRainLoop(context: AudioContext) {
  const rate = 24000;
  const length = rate * 17;
  const overlap = Math.round(rate * .42);
  const result = context.createBuffer(2, length, rate);
  let seed = 7463;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  let wash = 0;
  let air = 0;
  let previous = 0;
  let tap = 0;
  let tapTone = 0;
  let tapBalance = 0;
  let nextTap = 0;
  const left = result.getChannelData(0);
  const right = result.getChannelData(1);
  for (let i = 0; i < length + overlap; i++) {
    const noise = random() * 2 - 1;
    wash += (noise - wash) * .032;
    air += (noise - air) * .24;
    tapTone += (noise - tapTone) * .39;
    if (i >= nextTap) {
      tap = .018 + random() ** 2 * .082;
      tapBalance = random() - .5;
      nextTap = i + Math.round(rate * (.032 + random() ** 2 * .24));
    }
    tap *= .9968;
    const bed = (wash * .27 + (air - wash) * .065) * (.85 + .15 * Math.sin(i / rate * 1.2));
    const bead = tapTone * tap;
    const side = (air - previous) * .036;
    previous = air;
    const l = bed + bead * (.8 + tapBalance * .6) + side;
    const r = bed + bead * (.8 - tapBalance * .6) - side;
    if (i < length) {
      left[i] = l;
      right[i] = r;
    } else {
      const j = i - length;
      const blend = .5 - .5 * Math.cos(Math.PI * j / overlap);
      left[j] = l + (left[j] - l) * blend;
      right[j] = r + (right[j] - r) * blend;
    }
  }
  return result;
}
