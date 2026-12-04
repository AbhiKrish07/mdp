"""Training phrases for the command model. TEST holds separately written phrasings never used in training."""
from __future__ import annotations
import itertools

PREFIX = ["", "please ", "can you ", "could you ", "hey ", "now ", "would you ", "i want you to "]
SUFFIX = ["", " please", " for me", " now"]
OBJ = ["mug", "cup", "pen", "notebook", "textbook", "book", "laptop", "cube", "ball", "battery", "eraser"]

COMMANDS = {
    "wave_left": ["wave your left arm", "wave with your left hand", "left arm wave", "say hi with your left arm"],
    "wave_right": ["wave your right arm", "wave with your right hand", "right arm wave", "say hi with your right arm"],
    "wave_both": ["wave", "wave at me", "wave both arms", "give me a wave", "say hello with your arms", "greet me with a wave"],
    "point_left": ["point left", "point with your left arm", "extend your left arm to point"],
    "point_right": ["point right", "point with your right arm", "extend your right arm to point"],
    "point_both": ["point forward", "point with both arms", "point ahead", "point straight"],
    "nudge": ["nudge", "give me a nudge", "do the nudge gesture", "poke forward gently"],
    "reach": ["reach out", "reach forward", "stretch your arms forward", "extend your arms"],
    "neutral": ["go to neutral", "rest your arms", "relax your arms", "reset your pose", "put your arms down"],
    "open_both": ["open your hands", "open your grippers", "open both claws", "let go with both hands"],
    "open_left": ["open your left hand", "open the left gripper"], "open_right": ["open your right hand", "open the right gripper"],
    "close_both": ["close your hands", "close your grippers", "shut both claws", "pinch with both hands"],
    "close_left": ["close your left hand", "close the left gripper"], "close_right": ["close your right hand", "close the right gripper"],
    "describe_scene": ["what do you see", "describe my desk", "describe the scene", "look around and tell me what is there", "what is on my desk", "take a look at the desk"],
    "identify": ["identify this object", "what is this thing", "what am i holding", "identify the {o}", "what is that {o}", "tell me about the {o}"],
    "read_document": ["read my notebook", "read this page", "read the document", "read my notes aloud", "what does the page say"],
    "explain_diagram": ["explain the diagram", "explain this figure", "walk me through the diagram in the book", "what does the diagram show"],
    "locate_object": ["where is my {o}", "find my {o}", "show me the {o}", "point at the {o}", "where did i leave the {o}", "can you find the {o}", "where's the {o}"],
    "grab_object": ["pick up the {o}", "grab the {o}", "grab my {o}", "take the {o}", "hold the {o}", "lift the {o}", "fetch the {o}"],
    "put_down": ["put it down", "put that down", "place it on the desk", "drop it gently", "set it down", "let go of it and put it down"],
    "sensor_status": ["sensor status", "how are your sensors", "check the temperature", "what are the sensor readings", "how far is the nearest object", "any sensor faults"],
    "robot_status": ["robot status", "how much battery do you have", "what is your battery level", "are you docked", "how are you doing system wise"],
    "desk_time": ["how long have i been at my desk", "how long have i been working", "how long have i been sitting", "when did i last take a break"],
    "recall_context": ["what was i working on", "what am i working on", "remind me what i was doing", "what did i say i was working on"],
    "remember_context": ["i am working on the dock design", "i'm working on my physics assignment", "i am busy with servo calibration", "remember that the report is due friday", "i'm focusing on firmware today"],
    "day_recap": ["recap my day", "summarise my day", "give me my daily summary", "what did i get done today", "end of day report"],
    "create_task": ["add a task to review the cad", "create task: order servos", "remind me to charge the battery", "add to my to-do list: email my guide", "new task solder the dock"],
    "save_note": ["save a note: pins are on gpio four", "take a note that the elbow binds", "write down the torque is low", "jot down buy m3 screws", "make a note: test the speaker"],
    "focus": ["start a focus session", "start a 25 minute focus timer", "focus mode for 50 minutes", "begin a pomodoro", "help me concentrate for 15 minutes"],
}
CHAT = ["hello", "good morning", "how are you", "tell me a joke", "what is a resistor", "explain ohm's law", "who are you",
        "what can you do", "i am tired", "thank you", "that was helpful", "what is inverse kinematics", "how does pwm work",
        "write a python function to add numbers", "what should i study first", "i feel stressed about exams",
        "explain how a servo motor works", "what is the capital of france", "give me some advice", "why is the sky blue",
        "what do you think about robots", "can you help me with my homework", "how do i debug a serial port",
        "what is the difference between spi and i2c", "motivate me", "goodbye", "see you later", "nice to meet you",
        "is a raspberry pi fast enough", "what is a pull up resistor", "how do waves travel", "what is the point of this theory",
        "explain open source licences", "how do i open a file in python", "where is paris", "read me a poem about rain",
        "do not wave", "don't move your arms", "the left side of the equation", "i need a break from this argument",
        "how long is a light year", "what is on the news", "remind me why gravity exists", "can you point out the flaw in my logic"]

TEST = [
    ("wave_left", "could you do a wave using the left arm"), ("wave_right", "right hand wave please"), ("wave_both", "hey wave to me"),
    ("point_left", "point to the left side"), ("point_right", "use your right arm to point"), ("nudge", "give a little nudge"),
    ("neutral", "put your arms back to rest"), ("open_both", "open up both grippers"), ("close_left", "shut your left gripper"),
    ("close_both", "close both of your hands"), ("describe_scene", "tell me what you can see"), ("read_document", "please read what is in my notebook"),
    ("explain_diagram", "can you explain the figure in this textbook"), ("locate_object", "i lost my pen where is it"),
    ("locate_object", "help me find the coffee mug"), ("sensor_status", "give me the sensor readings"), ("robot_status", "what's your battery at"),
    ("desk_time", "how long have i been sitting here"), ("recall_context", "what was it i was working on earlier"),
    ("remember_context", "i am working on the gripper linkage"), ("day_recap", "can you recap today for me"),
    ("create_task", "add a task to print the foot"), ("save_note", "take a note that the camera cable is loose"),
    ("focus", "start a focus session for 40 minutes"), ("grab_object", "can you pick the cube up"), ("grab_object", "grab that battery"),
    ("put_down", "okay put it back down"), ("chat", "hi there"), ("chat", "what is a capacitor"),
    ("chat", "i am feeling bored"), ("chat", "explain how i2c addressing works"), ("chat", "thanks a lot"), ("chat", "who made you"),
]


def training_pairs() -> list[tuple[str, str]]:
    held_out = {t for _, t in TEST}
    pairs = []
    for label, phrases in COMMANDS.items():
        expanded = [p.format(o=o) for p in phrases for o in (OBJ if "{o}" in p else [""])]
        pairs += [(f"{a}{p}{b}", label) for p, a, b in itertools.product(expanded, PREFIX, SUFFIX)]
    pairs += [(f"{a}{p}{b}", "chat") for p, a, b in itertools.product(CHAT, ["", "hey ", "so ", "please ", "can you "], ["", " please", " today"])]
    return [(t, label) for t, label in pairs if t not in held_out]
