import { redirect } from "next/navigation";

/** The sidebar (present on every page via the root layout) now covers what
 * this page used to do — browsing and uploading documents — so old links to
 * /library just land on the home page instead of a dead route. */
export default function LibraryRedirectPage() {
  redirect("/");
}
