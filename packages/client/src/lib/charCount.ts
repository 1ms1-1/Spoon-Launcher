/**
 * How long a reply reads on screen: hidden notes, tags and pictures left out, line breaks not
 * counted. `withSpaces` is the usual 글자수 (spaces included); `noSpaces` leaves spaces out too.
 */
export function countReplyChars(text: string): { withSpaces: number; noSpaces: number } {
  const plain = text
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/\r?\n/g, "");
  const chars = Array.from(plain);
  return { withSpaces: chars.length, noSpaces: chars.filter((c) => !/\s/.test(c)).length };
}
