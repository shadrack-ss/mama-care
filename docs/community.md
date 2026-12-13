# Community (contract v2.9)

A place where a mother can ask a question and other mothers, nurses and doctors reply, like a small forum. English only for now.
All posts in this build are invented (CLAUDE.md rule 1): no real mothers' words until the legal review.

## Who can do what
| | Read | Ask / reply | Vote, report | Hide, restore, see reports |
|---|---|---|---|---|
| Mother | yes | yes | yes | no |
| Her next of kin | yes | **no** | no | no |
| Nurse or doctor | yes | yes (answer carries a **Nurse** or **Doctor** badge) | yes | yes |
| Administrator | yes | no (no clinician badge) | no | yes |

The badge is decided on the server from the signed-in person's role. A request cannot name its own badge (the body schema is strict).

## Privacy
- A mother appears only as a **handle** such as `Mama-4821`, made at random the first time she opens the community. It is not derived from her name, phone or ID.
- No response ever holds a mother's name, phone, facility, Mama Care ID or database id. The author's id stays on the server for ownership and moderation. A test scans every response for this.
- Posts and replies cannot carry a **phone number, email address, web link or ID number** (Mama Care ID or national ID): the server answers 422 and the screen says why, as she types.
- Reply notices are **in-app only** (the "Replies" button and a badge on the Community tab). No SMS, no push (rule 3), and the notice never repeats what someone wrote.
- The audit log records hide, restore and dismiss with ids only, never the text.
- Staff show as "Nurse Prossy · Kamwokya HC III": a professional name and a facility, as a clinician would sign a note.

## Safety
- **Danger-sign banner.** If a draft or post mentions things like heavy bleeding, a severe headache, blurred vision, a baby moving less, fits, waters breaking, high fever, trouble breathing or a swollen face and hands, the screen shows "This may be an emergency... go to your nearest clinic now". It never blocks a post (rule 5: flags inform) and the wording is **provisional** (rule 7, `packages/shared/src/community.ts`).
- **Reports and hiding.** Anyone who can write can report a post or reply (spam, unsafe medical advice, personal information, abusive, other). Three different people fold it as "Under review" for everyone. Staff open **Reports** (staff desk, and the administrator console), then **Hide** with a reason the author sees, or **Keep it**. Hidden content shows a tombstone to everyone but staff and its author.
- **Limits.** 20 posts and replies an hour per person, title up to 120 characters, post up to 2000, reply up to 1000, replies one level deep.

## Rooms
Pregnancy questions, Food and nutrition, After the baby comes, Clinic and visits, and **Ask a nurse**, which is hosted by nurses and doctors: their answers are listed first. The five rooms are created by the migration, so every environment has them; **Reset demo data** adds invented posts (handles `Mama-7xxx`), one answered by a nurse, one reported post waiting in the queue.

## Votes and search
One vote per person per post or reply, never your own, changeable and removable. **Most helpful** sorts by score; **Not answered yet** lists posts with no replies; search looks in titles and text.

## Not built
Languages (Luganda, Runyankole), photos, direct messages between mothers, following a topic, push or SMS for replies, editing a post (delete and write again), live updates (the open thread refreshes every 10 s), an admin policy screen for the limits, and a block list.
