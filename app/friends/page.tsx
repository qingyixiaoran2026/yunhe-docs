import { redirect } from "next/navigation";

export default function FriendsPage() {
  redirect("/?messenger=1");
}
