# Assumptions and limits

## Geometry
Meshes, pivots, link lengths, travel ranges and poses come from the CAD R1 package. The CAD files name sides
from the viewer; the simulator uses the robot's own left and right. Animated eyes replace the static CAD eyes.
The CAD keeps the hands level in every pose, and so does the simulator.

## Virtual only
- **Extended mobility (on by default):** knees, walking gait, crouch, hip lean and grasping from the desk do not
  exist in the R1 hardware, whose shoulders are too high to reach the desk. Turn it off in Robot physics to see
  the rigid design. Grasping is kinematic: no friction, force, weight or balance is modelled. Only objects
  narrower than the 22.6 mm gripper opening can be held.
- **Locomotion:** the physical robot has no wheels or walking legs. WASD movement is a research simulation.
- **Head yaw (Q/E):** there is no neck actuator in the 6-servo design.
- The older project specification describes a wheeled body; this simulator follows the fixed-leg design.

## Physics fidelity
Kinematic approximation only. No mass, friction, tipping, torque, stress, pinch force or arm–object forces.
Arm contact is reported, not resolved. Nothing here validates mechanical safety. Servo load is a heuristic.

## Sensors, power, vision, AI
Sensor values are ground truth plus configurable noise and faults. Battery capacities, power draw and thermal
constants are plausible placeholders, not measurements. Vision results are derived from the virtual scene, not
image recognition. Commands use a small model trained on templated phrases (see data/brain/metrics.json); expect errors on unusual wording. The Ollama chat model is prompt-customised, not weight-trained. Summaries are extractive.

## Not covered
The serial adapter and ESP32 firmware are untested on hardware (firmware CRC and keyframe sequencing are TODO).
Speech-to-text is the browser's optional dictation; speech output is the browser's, not Piper.
Awareness uses virtual presence, not real face detection.
No authentication, no calendar sync, reminders only alert while the app is open.
