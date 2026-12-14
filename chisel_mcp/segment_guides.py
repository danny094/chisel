# SPDX-License-Identifier: AGPL-3.0-or-later
# Copyright (C) 2026 danny and Chisel contributors
"""How parts are usually split, per kind of model: fixed names and where the borders go.

An image model only says roughly where a part is (a box). The exact line is found afterwards by snapping to
the nearest crease, so the rules say which crease a border belongs to. Borders follow the body or object,
never clothing or paint: a leg starts at the groin crease whether or not there are shorts.
"""

GUIDES = {
    "humanoid": {
        "labels": ["head", "torso", "pelvis", "arm_R", "hand_R", "arm_L", "hand_L", "leg_R", "foot_R", "leg_L",
                   "foot_L"],
        "rules": [
            "head: the head with the neck, down to the collarbones in front and the base of the neck behind",
            "torso: chest, belly and back, from the collarbones down to the waist (navel height)",
            "pelvis: from the waist down to the groin crease in front and the bottom of the buttocks behind; "
            "its lower edge is where the legs begin, NOT the hem of shorts or underwear",
            "arm: from the shoulder cap (the round deltoid belongs to the arm) to the wrist crease",
            "hand: from the wrist crease to the finger tips",
            "leg: from the groin crease / under the buttocks down to the ankle",
            "foot: from the ankle down, toes included",
            "clothing, armor and shoes do not move a border: a boot belongs to foot and leg as the body below it",
        ],
    },
    "face": {  # refining a head (segment_apply within="head"), on a zoomed view of the head
        "labels": ["scalp", "face", "eye_R", "eye_L", "nose", "mouth", "ear_R", "ear_L", "neck"],
        "rules": [
            "eye: the eyeball with both eyelids, from the brow ridge down to the top of the cheek",
            "nose: from the bridge between the eyes to the nostrils, both wings included",
            "mouth: both lips up to the lip line and the corners of the mouth",
            "ear: the whole ear shell, where it leaves the side of the head",
            "scalp: the skull above the forehead line and behind the ears (hair belongs here)",
            "face: forehead, cheeks, chin and jaw: everything of the front that is not eye, nose or mouth",
            "neck: below the jaw line down to where the head part ends",
        ],
    },
    "quadruped": {
        "labels": ["head", "neck", "torso", "tail", "leg_FL", "leg_FR", "leg_BL", "leg_BR", "paw_FL", "paw_FR",
                   "paw_BL", "paw_BR"],
        "rules": [
            "head: skull, snout and ears, down to the back of the jaw",
            "neck: from the back of the jaw to the shoulders",
            "torso: chest, belly and back, from the shoulders to the base of the tail",
            "leg: from where it leaves the torso (shoulder or hip crease) to the wrist or hock",
            "paw: from the wrist or hock down",
            "F/B = front/back, L/R = the animal's own left/right",
        ],
    },
    "vehicle": {
        "labels": ["body", "hood", "roof", "windows", "bumper_front", "bumper_rear", "wheel_FL", "wheel_FR",
                   "wheel_BL", "wheel_BR", "lights"],
        "rules": [
            "wheel: tyre and rim, not the fender around it",
            "windows: all glass as one part unless asked otherwise",
            "bumpers: the parts below the lights at the very front and back",
            "body: everything else of the shell",
        ],
    },
    "furniture": {
        "labels": ["seat", "back", "armrest_L", "armrest_R", "legs", "frame", "top", "apron", "leg_FL", "leg_FR",
                   "leg_BL", "leg_BR"],
        "rules": [
            "one part per separate piece a carpenter would make (seat cushion, backrest, armrest, legs)",
            "legs: all legs as one part unless asked otherwise; one part per leg (leg_FL ...) when the legs are "
            "to be made or replaced one by one",
            "table: top = the plate, apron = the frame rails under it, legs below the apron",
        ],
    },
}

COMMON = [
    "Give one tight box per part you can see; skip parts you cannot see in this view.",
    "_L/_R are the MODEL's own left/right: in a front view its left side is on the RIGHT of the image, in a back "
    "view on the LEFT.",
    "Boxes may overlap: where they do, the smaller box wins, so a hand box inside the arm box is right.",
]


def guide_text(kind):
    g = GUIDES.get(kind)
    if not g:
        return ("Name the main parts with short English words; add _L/_R for parts on both sides. Borders go to "
                "the creases between parts (where one piece meets the other), not to paint or clothing. "
                + " ".join(COMMON))
    return ("Use exactly these labels: " + ", ".join(g["labels"]) + ". Where the borders go: "
            + "; ".join(g["rules"]) + ". " + " ".join(COMMON))
