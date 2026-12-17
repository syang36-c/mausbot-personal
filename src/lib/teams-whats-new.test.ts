import { expect, it } from "vitest";
import { startTeamsUrl } from "./teams-whats-new";
import { startTeamUrl } from "./whats-new";

it("keeps the correct source on team links", () => {
  expect(startTeamUrl(false), "What's new's Team slide keeps its tag").toBe("https://cloud.openmausbot.com/pro/buy?plan=team&src=app_whats_new_team");
  expect(startTeamsUrl(false), "and the Teams popup its own").toBe("https://cloud.openmausbot.com/pro/buy?plan=team&src=app_whats_new_teams");
});
