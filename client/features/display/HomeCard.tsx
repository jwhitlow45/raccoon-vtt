import { useState } from "react";
import { Card } from "../../components/Field.tsx";
import { ActionRow, Main } from "../../components/kinds/index.ts";
import { navigate } from "../../lib/navigation.ts";
import { theme } from "../../lib/theme.ts";
import { displayPath, rememberedDisplayRoom } from "./remember.ts";

/**
 * Home's way to a table display (docs/design/design-v1-dm-tools.md 3.1): a TV's
 * browser opens `/display` here and types the DM's code. A device already
 * paired goes back to its room, and Leave there brings it back here.
 */
export function TableDisplayCard() {
  const [roomId] = useState(rememberedDisplayRoom);
  return (
    <Card title="Table display (TV)">
      <p style={{ margin: 0, color: theme.color.textMuted, fontSize: theme.font.body14, lineHeight: theme.leading.body }}>
        Show the map on a TV or big screen for everyone at the table, as the players see it. Open this page on that
        screen, then type the code the DM gives you.
      </p>
      {roomId ? <ActionRow main={<Main onClick={() => navigate(displayPath(roomId))}>Open the table display</Main>} /> : null}
      <ActionRow
        main={
          <Main solid={false} onClick={() => navigate("/display")}>
            Set up this screen
          </Main>
        }
      />
    </Card>
  );
}
