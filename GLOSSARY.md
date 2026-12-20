# Small Dot

A desktop companion that surfaces time-sensitive events from Orca and connected bots on the user's monitor and lets the user respond inline.

## Language

**Dot**:
The persistent, movable collapsed anchor positioned on a monitor edge that signals idle or pending status and opens into a **Card**.
_Avoid_: Notch, widget, icon, pill

**Card**:
The expanded overlay that opens from the **Dot** to display an **Alert** and its available actions.
_Avoid_: Popup, toast, modal, message box

**Alert**:
A single incoming event or message from a **Source** that calls for the user's awareness or response.
_Avoid_: Notification, ping, message

**Source**:
The origin of an **Alert** — an Orca agent session, an Orca bot, or an external webhook.
_Avoid_: Sender, producer, origin

**Reply**:
A response sent from a **Card** back to its **Source**, either as a chosen quick option or free-form text.
_Avoid_: Answer, command, callback

**Alert Kind**:
The category of an **Alert** (`input_needed`, `task_done`, or `bot_message`) that governs its visual treatment and persistence.
_Avoid_: Type, severity, level
