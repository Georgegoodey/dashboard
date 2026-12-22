import { expect, it } from "vitest";
import { point, route } from "@/test/homes";
import { activePoints, describeJourney, minutesText, routesFor, worstMinutes } from "./format";

const commutes = [route(1, 22), route(2, 50), route(1, 27, { profile_id: 2 }), route(3, null)];

it("keeps only the points that are switched on", () => {
  expect(activePoints([point(1, "Work"), point(2, "Gym", { enabled: false })]).map((p) => p.label)).toEqual(["Work"]);
  expect(activePoints(undefined)).toEqual([]);
});

it("writes a home's times to a point, longest last or not", () => {
  expect(routesFor(commutes, 1)).toHaveLength(2);
  expect(minutesText(commutes, 1)).toBe("22 / 27 min");
  expect(minutesText(commutes, 2)).toBe("50 min");
  expect(minutesText(commutes, 9)).toBe("–");            // not planned yet
});

it("takes the longest journey as the time to a point", () => {
  expect(worstMinutes(commutes, 1)).toBe(27);
  expect(worstMinutes(commutes, 3)).toBeNull();           // planned, but there is no route
});

it("describes a journey in words", () => {
  expect(describeJourney({ direction: "to_place", anchor: "arrive_by", local_time: "09:00", weekday: 1 }, "Work")).toBe("To Work, arrive by 09:00 on Tuesday");
  expect(describeJourney({ direction: "from_place", anchor: "depart_at", local_time: "18:00", weekday: 4 }, "Work")).toBe("From Work, leave at 18:00 on Friday");
});
