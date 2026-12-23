// NO-SHOW-ban (D-1141): whether the no-show warning renders, carried down from the session.
//
// The value comes from the server's answer on the session query (`me` in server/routers.ts), which
// reads the same switch that decides whether the no-show endpoints exist. It is handed down through
// context rather than read by each mount, so a mount rendered outside the app shell (a component
// test, a preview) simply gets the safe default: off, which is also what the server does when the
// switch is unset.
import { createContext, useContext } from "react";

export const NoShowBanContext = createContext<boolean>(false);

export const useNoShowBan = (): boolean => useContext(NoShowBanContext);
