# Faults
| ID | Cause | What tells it apart |
|---|---|---|
| C1 | Area power cut | Supply gone, neighbours dark |
| C2 | Station supply tripped | Supply gone, neighbours have power |
| C3 | Low or unstable voltage | Out of range, many slots |
| C4 | Charger unit failed | One slot dead with any battery |
| C5 | Charger overheated | Hot charger, blocked vents |
| C6 | Loose or dirty connector | Current drops in and out |
| C7 | Battery protection fault | Same battery fails anywhere |
| C8 | Battery deeply discharged | Very low voltage, tiny current |
| C9 | Battery overheating | Hazard path |
| C10 | Station offline only | Stale readings, lights normal |
| C0 | Something else | Always above zero |

In the simulator, C7, C8 and C9 follow the battery; C4, C5, C6 and C0 stay with the slot. C1 and C2 look the same from the readings, so only the neighbours check separates them. Codes name the symptom: C4 and C7 both show `E20`.

Stale means unknown. These are our assumptions, not Battery Smart data. See [[Architecture]].
