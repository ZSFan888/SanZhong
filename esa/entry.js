import { createGateway } from "./gateway.js";

// Supplied by build:esa, never sent to the browser as a frontend variable.
export default createGateway({ backendOrigin: __SANZHONG_BACKEND_ORIGIN__ });
