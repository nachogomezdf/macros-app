// iOS y Android (maskable) recortan el ícono con su propia forma: estos dos van
// a sangre, sin las esquinas redondeadas de favicon.svg. Corre después de pwa:assets.
import { readFileSync } from "node:fs";
import sharp from "sharp";

const square = Buffer.from(readFileSync("public/favicon.svg", "utf8").replace(' rx="112"', ""));
await sharp(square, { density: 300 }).resize(180, 180).png().toFile("public/apple-touch-icon-180x180.png");
await sharp(square, { density: 300 }).resize(512, 512).png().toFile("public/maskable-icon-512x512.png");
console.log("Íconos a sangre listos");
