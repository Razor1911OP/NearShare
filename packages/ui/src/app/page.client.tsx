import { ClientOpening } from "@/features/shell/client-opening";
import OpeningPage from "@/features/shell/opening-page";

export default process.env.NEXT_PUBLIC_NEARSHARE_ANDROID_HOST_UI === "1" ? OpeningPage : ClientOpening;
