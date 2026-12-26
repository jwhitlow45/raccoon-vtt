import { ROWS } from "../rules/hexWalls.testkit.ts";
import { randomWalks } from "./hexFile.walks.testkit.ts";

// Hex columns are in hexFile.columns.random.test.ts.
randomWalks("hex rows", ROWS);
