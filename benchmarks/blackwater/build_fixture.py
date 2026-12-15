"""Build the frozen synthetic Blackwater transcript and its separate evaluator key."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from random import Random
from statistics import median
import re

ROOT = Path(__file__).parent
VERSION = "v2-full"
SOURCE = ROOT / "source" / VERSION
INPUT = ROOT / "fixtures" / VERSION
GOLD = ROOT / "gold" / VERSION

# A scene provides its own props and authored plot beats. These exchanges model
# exploration, rules questions, tactical table talk and the pauses between beats.
ACTIONS = (
    ("Can I get a look at the {prop} from here?",
     "From where you're standing the {prop} is half in shadow.",
     "I move enough to see the back without actually leaning on it.",
     "Are you looking for a seam, or for something moving?",
     "A seam. If something's moving I'll probably see that anyway.",
     "All right, roll for the seam."),
    ("I set the lantern where it shines across the {prop}.",
     "You doing that with the shutter open or just letting out the slit?",
     "Just the slit. Everybody else hang on until your eyes adjust.",
     "The light picks out an edge, and the shadow behind it is about a finger wide.",
     "Could I get a knife in there without levering it yet?",
     "Try it gently. You'll feel it if the edge pulls away."),
    ("Before we all move, where's the {prop} in relation to us?",
     "Closer on your side. Anybody across from you would have to walk around.",
     "Then I hold up a hand for nobody to follow yet.",
     "Does that mean me too? I'm the one who can actually see you.",
     "Especially you. I don't want to lose where the safe ground is.",
     "Give me a check for the part you can't already see."),
    ("If I pull near the {prop}, do I have something to brace against?",
     "On your left, maybe. You can't reach both at once without turning around.",
     "All right, wait. Who's closest to me in the actual marching order?",
     "I'm just behind you. If you need a hand there's room for mine.",
     "Can we try this quietly? I don't want everyone else to turn around.",
     "Show me how far you pull before you pause."),
    ("Hold on, I'm putting the {prop} on the map.",
     "Is that the little box or the line that looks like a staircase?",
     "The little box. It was supposed to look like a box.",
     "Move it about this far. You left out the space where you're standing.",
     "Oh. Could two of us pass side by side there?",
     "Probably, if one turns sideways. Do you want to check before making everyone cross?"),
    ("Do I hear that on this side of the {prop} or past it?",
     "Stand still a second. You're making most of the noise yourself right now.",
     "That's the other thing I wanted to know. I stop moving.",
     "Now there's just the {ambient}.",
     "Does it get louder if I lift my head up?",
     "Could be. Give it a few seconds and listen again."),
    ("Could I pass this strap around the {prop} without tying anything on?",
     "There's room to thread it. What are you holding on the free end?",
     "Just the strap. I'm keeping the rest coiled up in my other hand.",
     "I take the coil, then. You don't need to be doing both.",
     "Thanks. Please don't let it all pay out at once.",
     "Try it and see how much slack you can leave."),
    ("Can we go around the {prop} instead of over it?",
     "One side is narrower than the other. Which way do you want to test first?",
     "The wide side. Leave room for me to walk back out if it turns.",
     "I move the little wooden thing on the map, but only up to here.",
     "Wait, how far did I go while they were talking?",
     "You can still reach the person behind you."),
    ("I'm checking whether the {prop} would shift if I bumped it.",
     "What are you using to test it?",
     "The heel of my hand. I don't put everything I've got into it.",
     "There's a little movement, or your hand's moving against the wet edge.",
     "Can I tell which without cracking anything?",
     "Give it a lighter touch and tell me what you expect to feel."),
    ("I wait by the {prop} and watch the others work.",
     "Are you holding their light or just letting it sit?",
     "I'm holding it. I want to see when they get their feet clear.",
     "Point it lower. Right now you're just shining it directly at my face.",
     "Sorry. There. Is that any better?",
     "Better. Keep it there while you check whether they can get away from the edge."),
    ("What if we work from the {prop} back to the place we started?",
     "You mean back along the exact way you came in?",
     "The exact way, if we can remember where we had to step wide.",
     "I can remember the weird step. I don't remember which of the others moved.",
     "I go first, slow. If I stop, don't walk into me.",
     "Make a check for the places that look different from this direction."),
    ("Before I put weight down, is that attached to the {prop}?",
     "It looks attached from here. You haven't put any load on it yet.",
     "I was thinking I'd try with this bag before I use my body.",
     "Empty the mug out of it first or it'll be the loudest test in town.",
     "Fine. I put the mug down by my boot and lower the bag by the strap.",
     "Slowly. There's a spot where it might catch."),
)
CHECKS = (
    ("Did you want a check or a save?", "A check. Tell me what's on the face before the modifier."),
    ("I have advantage if she's actually helping.", "For this part, yes. Both of you can reach it."),
    ("That's cocked. Everybody saw that, right?", "It can stand against the screen. Roll it on the flat side."),
    ("Which die is mine? I had the one with the chipped corner.", "That's it by your elbow. Try not to send it under the book."),
    ("Does my proficiency apply to this?", "Tell me how you learned to do it. If it fits I'll let you add it."),
    ("I was counting the other column, wait.", "Read me the first number, then add the one beside the skill."),
    ("Should I use the lower one or are we past the wet part?", "You're past it. There's enough room to slow down."),
    ("Do I roll now or after they finish?", "Now's fine, but let them finish what they're saying first."),
    ("Can I use my reaction for that?", "Nobody's reacting yet. This is still you deciding whether to do it."),
    ("Is a straight roll okay? I'm not sure I have anything for this.", "Straight is fine. You still get to describe how you do it."),
    ("Would this be easier if you held the light straight across?", "I'll hold it where you point. Let me know once the glare's gone."),
)
SUCCESS = (
    ("You get it past the bad spot.", "I hold there until the next person says they're ready."),
    ("It goes through cleanly this time.", "Okay. Leave me enough room to move my other hand."),
    ("The weight settles the way you wanted.", "I signal from down low where they'll actually see my hand."),
    ("That gets you just far enough to see the gap.", "I quit while I'm ahead and show them where it is."),
    ("You catch it moving before it falls.", "I'll put it down before anybody else has to grab for it."),
    ("The second angle is much clearer.", "That's all I needed. Somebody take the light back."),
    ("There's a solid spot where you were testing it.", "I tell the others to aim for that exact bit."),
)
FAILURE = (
    ("You feel your footing go. You have time to take the weight back.", "I pull my hand away. No sense pushing it from here."),
    ("That's enough to learn how it binds. It isn't enough to get through.", "I back up and let the next person have a look."),
    ("There's a scrape that sounds louder than it probably is.", "I'm still. I want to hear whether anything answers it."),
    ("The edge tips out further than you expected.", "I get my foot clear before I try anything else."),
    ("Your sleeve catches. It doesn't tear, but you need your other hand.", "I give the light to the person behind me."),
    ("You can see the place you wanted to reach. You can't put your weight there.", "I mark the spot with my finger, then move back."),
    ("Everything shifts together. You still don't know which part started it.", "I stop the test without trying to force it the rest of the way."),
)
TABLE_TALK = (
    ("Whose drink is this by the {prop} on the map?", "Mine. Leave the cap on if you're moving it."),
    ("Is the cat on the speaker again?", "Yeah, one second. Come on, move your foot."),
    ("I've got the near end. Who wrote down what side we came in on?", "You did. Turn the notebook around."),
    ("Can I borrow what's under your sheet?", "The pencil? Yeah. It's blunt but it won't rip the paper."),
    ("I thought that was my turn, sorry.", "It can be. I'm just moving the marker back to where you said."),
    ("No, keep the window cracked. I finally stopped getting too warm.", "Sure. Can you still hear us over the street?"),
    ("I can't see the corner of the map any more.", "Slide the tray over to me. I'll hold it on my lap."),
    ("There's salt all over my character sheet.", "Just sweep it onto the lid. Don't shake it onto the rug."),
    ("What was that noise?", "Lift your hand off the table. That's your sleeve rubbing the mic."),
    ("Can you reach the charger without crossing the cable?", "Give me a minute. Somebody else talk while I get it."),
    ("Sorry I thought you meant out of character.", "No, leave it. That's pretty much what I would have said anyway."),
    ("I've got it written down twice and I don't know why.", "Cross out the one in the margin. The other one has the arrow."),
    ("Is anyone actually using that chair?", "You can have it. Watch the one leg, it wobbles."),
    ("I want credit for remembering the spare batteries.", "You can have it as soon as we find where you put them."),
    ("Can you say that again? Something just clicked in my headphones.", "I'll show you on the map. Put your finger by the {prop}."),
    ("Can everybody back up one little bit? I can't see what you're pointing at.", "Me too. If you move the light first that might help."),
    ("You said left, but you pointed at my right hand.", "Your other left. Fine, I said the wrong one."),
    ("My elbow's tired from holding this in the air.", "Put it down. There, by the end of the card."),
)


APPROACHES = (
    "hold it nearly level", "keep it against my sleeve", "push from the low side",
    "lift just until it clears", "turn it away from the light", "pull it toward my knee",
    "put the flat edge down first", "hold it off the wet patch", "keep my wrist straight",
    "turn it the way we came in", "lean my shoulder against the wall",
    "leave enough slack to get out", "set it down while I stand up",
    "stay a whole step back from you", "keep it from touching the floor",
)
FEATURES = (
    "uneven edge", "spot above the waterline", "little raised part",
    "end in shadow", "narrow bit facing us", "place where it changes color",
    "side opposite the light", "part behind your hand", "smooth bit at the bottom",
    "place that's rubbed almost white", "bent part at the top", "far corner",
    "short bit that sticks out", "part closest to the wall",
)
GEAR = (
    "an empty sack", "the small lantern", "a brush", "a piece of cord", "a dry rag",
    "an old blanket", "an empty mug", "a strip of leather", "a spare bootlace",
    "an empty canvas pouch", "a slat of wood", "a bit of chalk",
)
TABLE_CHOICES = (
    ("If we leave {gear} by the {prop}, can we reach it on the way back?",
     "From here you can. Once you're past the {feature}, you might forget where it is.",
     "I'll keep it with me. Tell me when you need me to {move}.",
     "Fair. I want both hands free in case I have to go back for {gear2}."),
    ("Where are you in relation to the {prop}? I thought you went back already.",
     "I'm still by the {feature}. I've been waiting to see where you want the light.",
     "Put {gear} down, then come toward me at an angle.",
     "Okay. Let me bring {gear2} with me in case we need to keep it dry."),
    ("Can I tell if the {feature} on the {prop} is just from wear?",
     "It looks like that from here. If you {move}, you'll be able to see it from another side.",
     "I'll do that before I set {gear} down.",
     "There's no lettering or anything. You're mostly seeing where people would put a hand."),
    ("I'm tucked in by the {prop}. Has everybody got room to turn around?",
     "If you {move}, I think I can slip past your side.",
     "Wait for me to move {gear} first. It's right behind you.",
     "Got it. Don't drag {gear2} through whatever's on the {feature}."),
    ("Can I make a guide with {gear} here without leaving a mark?",
     "Sure. I'd stick one end near the {prop} so you can find it without the light.",
     "And have the loose end on this side of the {feature}. Does that make sense?",
     "To me it does. If anybody goes first, remind them to {move}."),
    ("Does the {ambient} make it hard to hear the person next to the {prop}?",
     "They're clear when they say it toward you. The rest bounces around.",
     "I point toward the {feature} and hold up {gear} in case they can't hear.",
     "Yeah, I saw that. Do you want me to {move} or stay where I am?"),
    ("Hang on, I'm trying to write down where {gear} is.",
     "You're moving it beside the {prop}. Erase it from where you had it earlier.",
     "Is that mark the {feature} or just where your pencil stopped?",
     "That's the edge of the paper under it. If you lift off {gear2} you can see."),
    ("I'm thinking of passing {gear} over before you're all the way up.",
     "Can you get as high as the {prop} without touching the {feature}?",
     "If I {move}, probably. Will you take my end before I let it go?",
     "I'll reach as soon as you can see where my hand is."),
    ("If the {prop} isn't safe to touch, can we just walk along the wall?",
     "You might brush the {feature}, but you don't need to put anything on it.",
     "I'll take {gear} in my outside hand and {move}.",
     "I'll wait until you're past me. It's no good if we both pick the same spot."),
    ("Would {gear} make that less slippery?",
     "Under the {feature} of the {prop}? Maybe for one person, if they {move}.",
     "Try it before everybody lines up. I have {gear2} ready if it goes wrong.",
     "I like that better than having all of us trying to lean over at once."),
)
ADJUSTMENTS = (
    "I slide {gear} along the {feature} instead of pulling it.",
    "I pass {gear} back before I {move}.",
    "I try to {move}, but keep the {prop} between me and the light.",
    "Give me {gear2}. I'm going to keep {gear} against the {feature}.",
    "I'll {move} until I can get a hand on the {prop}.",
    "I tell the next person where I put {gear} and let them test it by the {prop}.",
    "Before you move, let me pick {gear} up from the {feature}.",
    "Can you see {gear} from your side of the {prop}? Move it back if you can.",
)

def exchanges(rng, prop, ambient, style):
    gear, gear2 = rng.sample(GEAR, 2)
    context = {"prop": prop, "ambient": ambient, "feature": rng.choice(FEATURES),
               "gear": gear, "gear2": gear2, "move": rng.choice(APPROACHES)}
    card = TABLE_CHOICES[style % len(TABLE_CHOICES)]
    if rng.random() < .45:
        yield from (line.format(**context) for line in card)
        first, second = rng.choice(TABLE_TALK)
        yield first.format(**context)
        yield second.format(**context)
        yield rng.choice(ADJUSTMENTS).format(**context)
        alternate = dict(context, move=rng.choice(APPROACHES), gear=gear2, gear2=gear)
        yield from (line.format(**alternate) for line in rng.choice(TABLE_CHOICES)[-2:])
        yield rng.choice(ADJUSTMENTS).format(**alternate)
    else:
        action = ACTIONS[style]
        yield action[0].format(**context)
        # Keep the first response connected to the approach, then change the
        # next instruction and equipment depending on what is in reach.
        if rng.random() < .35:
            yield from (line.format(**context) for line in action[1:])
        else:
            yield from (line.format(**context) for line in card[1:])
            yield rng.choice(ADJUSTMENTS).format(**context)
        if rng.random() < .55:
            yield from rng.choice(CHECKS)
        roll = rng.randint(1, 20)
        bonus = rng.choice((2, 3, 4, 5, 6))
        total = roll + bonus
        yield rng.choice((
            f"{roll} on the die, so {total} with the {bonus}.",
            f"That's {total}. I have a plus {bonus} here.",
            f"I rolled a {roll}. Add {bonus}, so call it {total}.",
            f"Oh, {roll}. Does {total} do it?",
        ))
        outcome = SUCCESS if total >= 13 else FAILURE
        if rng.random() < .35:
            yield from rng.choice(outcome)
        else:
            reply, followup = rng.choice(
                (("The {feature} clears the {prop}. You can see it properly now.",
                  "I'll keep {gear} where it is until the person next to me is ready."),
                 ("That gives you enough room to {move} without getting stuck.",
                  "Hold on while I take {gear2} back. I can see the route now."),
                 ("You get {gear} where you want it without scraping the {prop}.",
                  "I point out the {feature} and let the others decide who goes first."),
                 ("It shifts away from the {feature} and holds. You've got a moment.",
                  "I keep my hand by the {prop} until you make it back across."))
                if total >= 13 else
                (("As soon as you {move}, the {prop} catches {gear}.",
                  "I stop there and ask the person beside me if they can free the little bit that's stuck."),
                 ("The {feature} starts to slide under your hand. You don't have to follow it.",
                  "I take {gear2} back first, then stand clear of the {prop}."),
                 ("It sounds like something's rubbing below the {feature}. It might be {gear}.",
                  "I stop where I am and wait for everyone to get a hand clear."),
                 ("You can't tell where the {prop} ends with the light pointed that way.",
                  "Forget the roll. I want to see it before I try to {move} again."))
            )
            yield reply.format(**context)
            yield followup.format(**context)
        yield rng.choice(ADJUSTMENTS).format(**context)


def segment(line):
    """Break long turns at speech boundaries, preserving every source word."""
    words = line.split()
    while len(words) > 16:
        ends = [i for i in range(5, 16) if words[i - 1].endswith((".", "?", "!", ",", ";"))]
        size = ends[-1] if ends else 12
        yield " ".join(words[:size])
        words = words[size:]
    if words:
        yield " ".join(words)


def load_scenes(number):
    scenes = []
    pending = None
    for line in (SOURCE / f"session-{number:03d}.txt").read_text().splitlines():
        if line.startswith("@ "):
            title, ambient, props = line[2:].split(" | ")
            scenes.append((title, ambient, props.split(", "), []))
        elif line.startswith("^ "):
            assert pending is None
            pending = line[2:].split(" | ")
        elif line == "^":
            assert pending is not None
            pending = None
        elif line:
            scenes[-1][-1].append((line, pending))
    assert pending is None
    return scenes


def fixture(number):
    rng = Random(f"{VERSION}/{number}/scene-layout")
    old = (ROOT / "fixtures/v1-short" / f"session-{number:03d}.txt").read_text().splitlines()
    lines, original_anchors, extra_anchors, scenes = [], {}, {}, []
    used_actions = Counter()

    def emit(line):
        first = len(lines) + 1
        lines.extend(segment(line))
        return list(range(first, len(lines) + 1))

    for title, ambient, props, beats in load_scenes(number):
        first = len(lines) + 1
        cues = []
        for line, gold in beats:
            if line.startswith("! "):
                start, _, end = line[2:].partition("-")
                start, end = int(start), int(end or start)
                cues.append([(old[index - 1], index, None) for index in range(start, end + 1)])
            elif gold:
                cues.append([(line, None, gold)])
            else:
                cues.append([(line, None, None)])

        # Run a different set of short table exchanges in each scene. Place
        # authored cues through the scene in order, keeping adjacent evidence
        # together when it represents one exchange in the original storyboard.
        rounds = rng.randrange(13, 17)
        # Give each scene a real entrance and exit, with the other authored
        # beats spaced among the play rather than tacked onto a single block.
        slots = [0, *sorted(rng.sample(range(1, rounds), len(cues) - 2)), rounds]
        by_slot = dict(zip(slots, cues))
        for step in range(rounds + 1):
            for line, original, gold in by_slot.get(step, ()):
                anchors = emit(line)
                if original:
                    original_anchors[original] = anchors
                if gold:
                    key, certainty, lifecycle, kind, title_gold, terms, predicates = gold
                    fields = [key, str(number), certainty, lifecycle, kind, title_gold, terms, predicates]
                    if key not in extra_anchors:
                        extra_anchors[key] = fields, []
                    extra_anchors[key][1].extend(anchors)
            if step == rounds:
                break
            prop = props[step % len(props)]
            frequencies = [used_actions[prop, i] for i in range(len(ACTIONS))]
            style = rng.choice([i for i, count in enumerate(frequencies) if count == min(frequencies)])
            used_actions[prop, style] += 1
            for line in exchanges(rng, prop, ambient, style):
                emit(line)
        scenes.append({"title": title, "first_line": first, "last_line": len(lines)})
    assert set(original_anchors) == set(range(1, len(old) + 1))
    return lines, original_anchors, extra_anchors, scenes


def build():
    inputs, rows, summaries = {}, [], []
    original_rows = (ROOT / "gold/v1-short/facts.tsv").read_text().splitlines()
    for number in range(1, 4):
        lines, original, extra, scenes = fixture(number)
        source = "\n".join(lines) + "\n"
        file = f"session-{number:03d}.txt"
        inputs[INPUT / file] = source
        # The importer draws timings using this same versioned clock.
        segments = clock(lines, number)
        summaries.append({
            "session": number, "file": file, "sha256": sha256(source.encode()).hexdigest(),
            "segments": len(lines), "words": sum(len(line.split()) for line in lines),
            "duration_ms": round(segments[-1]["end"] * 1000),
            "median_segment_ms": round(median(s["end"] - s["start"] for s in segments) * 1000),
            "unique_line_ratio": round(len(set(lines)) / len(lines), 4),
            "scenes": scenes,
        })
        session_rows = []
        for row in original_rows:
            fields = row.split("\t")
            if int(fields[1]) != number:
                continue
            anchors = [anchor for line in fields[2].split(",") for anchor in original[int(line)]]
            fields[2] = ",".join(map(str, sorted(set(anchors))))
            session_rows.append(fields)
        for fields, anchors in extra.values():
            session_rows.append(fields[:2] + [",".join(map(str, anchors))] + fields[2:])
        rows.extend(sorted(session_rows, key=lambda row: int(row[2].split(",")[0])))
    key = "\n".join("\t".join(row) for row in rows) + "\n"
    inputs[GOLD / "facts.tsv"] = key
    inputs[GOLD / "manifest.json"] = json.dumps({
        "fixture": VERSION, "gold_sha256": sha256(key.encode()).hexdigest(),
        "sessions": summaries,
    }, indent=2) + "\n"
    return inputs


def clock(lines, number):
    rng = Random(f"{VERSION}/{number}/timing")
    cursor = rng.uniform(3, 7)
    segments = []
    for index, line in enumerate(lines):
        words = len(line.split())
        speech = max(.46, words / rng.uniform(4.12, 6.8))
        start = round(cursor, 3)
        end = round(cursor + speech, 3)
        segments.append({"start": start, "end": end, "text": line})
        gap = rng.uniform(.10, 1.60)
        if rng.random() < .075:
            gap += rng.uniform(2.0, 9.0)
        if index in (len(lines) // 3, 2 * len(lines) // 3):
            gap += rng.uniform(160, 310)
        cursor = end + gap
    return segments


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Verify the committed files without rewriting them.")
    args = parser.parse_args()
    for path, content in build().items():
        if args.check:
            if not path.exists() or path.read_bytes() != content.encode():
                parser.error(f"Frozen fixture differs: {path.relative_to(ROOT)}")
        else:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(content.encode())


if __name__ == "__main__":
    main()
