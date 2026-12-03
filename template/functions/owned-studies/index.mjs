import service from "./service.cjs";
import {adapt} from "./private-preview-adapter.mjs";
export default adapt(service.handler);
