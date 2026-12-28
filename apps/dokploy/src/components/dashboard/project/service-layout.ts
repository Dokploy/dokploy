import { createContext, useContext } from "react";

export type ServiceLayout = "drawer" | "page";

export const ServiceLayoutContext = createContext<ServiceLayout>("drawer");

export const useServiceLayout = () => useContext(ServiceLayoutContext);
