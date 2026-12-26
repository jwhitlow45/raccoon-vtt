import { COLUMNS } from "../rules/hexWalls.testkit.ts";
import { randomWalks } from "./hexFile.walks.testkit.ts";

// Hex rows are in hexFile.random.test.ts.
randomWalks("hex columns", COLUMNS);
