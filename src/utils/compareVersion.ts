const parseVersion = (value: string) => {
  const match = value
    .trim()
    .match(
      /^v?(\d+(?:\.\d+)*)(?:-([\da-z-]+(?:\.[\da-z-]+)*))?(?:\+[\da-z.-]+)?$/i,
    );
  if (!match) return undefined;
  return { core: match[1].split('.'), prerelease: match[2]?.split('.') };
};

export const newer = (a: string, b: string): boolean => {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return false;

  for (
    let index = 0;
    index < Math.max(left.core.length, right.core.length);
    index++
  ) {
    const difference =
      Number(left.core[index] ?? 0) - Number(right.core[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }

  if (!left.prerelease || !right.prerelease) {
    return !left.prerelease && Boolean(right.prerelease);
  }

  for (
    let index = 0;
    index < Math.min(left.prerelease.length, right.prerelease.length);
    index++
  ) {
    const leftId = left.prerelease[index];
    const rightId = right.prerelease[index];
    if (leftId === rightId) continue;
    const leftIsNumeric = /^\d+$/.test(leftId);
    const rightIsNumeric = /^\d+$/.test(rightId);
    if (leftIsNumeric && rightIsNumeric) {
      const difference = Number(leftId) - Number(rightId);
      if (difference !== 0) return difference > 0;
      continue;
    }
    if (leftIsNumeric !== rightIsNumeric) return rightIsNumeric;
    return leftId > rightId;
  }

  return left.prerelease.length > right.prerelease.length;
};
