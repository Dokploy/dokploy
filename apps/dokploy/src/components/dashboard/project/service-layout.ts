import { createContext, useContext } from "react";

type ServiceLayout = "drawer" | "page";

export const ServiceLayoutContext = createContext<ServiceLayout>("drawer");

export const useServiceLayout = () => useContext(ServiceLayoutContext);

export const ServiceDrawerClosingContext = createContext(false);
