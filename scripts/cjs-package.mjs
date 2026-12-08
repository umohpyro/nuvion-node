// The root package.json says "type": "module"; this marks dist/cjs as CommonJS so Node and TypeScript read it that way.
import { writeFileSync } from "node:fs";
writeFileSync(new URL("../dist/cjs/package.json", import.meta.url), '{ "type": "commonjs" }\n');
