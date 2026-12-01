export type Milestone = { title: string; description: string };
export type Month = { date: string; events: Milestone[] };

const month = (date: string, events: [string, string][]): Month => ({
  date,
  events: events.map(([title, description]) => ({ title, description })),
});

// Dates are month-level milestones from the project history and weekly updates.
// A date marks progress reported in that month, not necessarily a release.
export const timeline: Month[] = [
  month("2026-11", [
    ["Luminos Assistant", "A conversational assistant can inspect rig state, consult project knowledge, and help operators plan experiments."],
    ["Reviewable action plans", "The assistant presents consequential hardware actions for operator review, with checks against the state they were prepared for."],
    ["Voice interaction", "Speech recognition and spoken replies add another way to work with the assistant."],
    ["A shared visual workspace", "Images, plots, and annotations give the operator and assistant a common place to examine data."],
    ["Session snapshots", "Rig settings and an HTML view of the interface can be saved and restored."],
    ["Connected emulators", "An emulated camera and DMD work together to exercise patterning and calibration without a microscope."],
    ["More robust DMD calibration", "Emulator-based tests exposed calibration errors under blur and noise and helped improve AprilTag registration."],
    ["Luminos Compress", "A standalone tool joined the repository for lossless compression and decompression of recordings."],
    ["Acquisition progress in the stream", "The camera window gained an overlay showing the progress of an acquisition."],
  ]),
  month("2026-10", [
    ["LabNode analysis network", "A redesigned network service connected acquisition computers with remote MATLAB and Python analysis jobs."],
    ["Tucsen Libra 5514 Pro", "The GenTL camera interface expanded to a CoaXPress-over-fiber camera."],
    ["Queued DMD sequences", "The ALP DMD interface gained a sequence queue for coordinated pattern delivery."],
    ["Modulator calibration", "A slide-based workflow can calibrate modulators and save the resulting calibrations."],
    ["More flexible well scans", "Randomized scanning and experiment sequencing continued to improve."],
  ]),
  month("2026-09", [
    ["GenICam camera support", "A GenTL interface brought Grasshopper and other GenICam cameras into the camera system."],
    ["Three synchronized cameras", "A Kinetix and two GenICam cameras were exercised together with DAQ triggering and compressed recording."],
    ["Resume multi-round runs", "A continue-from option made it possible to resume a multi-round acquisition."],
    ["Local autofocus stacks", "The autofocus handler gained local z-stack measurements for focus estimation."],
    ["Read compressed movie segments", "A fast reader made it possible to load selected frames from compressed recordings."],
    ["Saved DMD calibrations", "AprilTag-based calibration checks and saved transforms became accessible from the interface."],
  ]),
  month("2026-08", [
    ["Real-time movie compression", "Faster recording and decoding made compressed acquisition practical under high data loads."],
    ["Companded recording", "A companding path was developed alongside the lossless camera codecs."],
    ["Movable stream ROIs", "The stream gained multiple draggable regions and updated ROI plots."],
    ["Stream equalization options", "Additional equalization modes made it easier to inspect images across a range of brightnesses."],
    ["Stream display controls", "An in-window menu brought together display settings for the live image."],
    ["Multiple stage controls", "Stage controls were refined for rigs with more than one motion device, including the Sutter MP285."],
    ["Standalone emulated camera", "The emulator gained a camera-only acquisition mode that does not require a DAQ."],
  ]),
  month("2026-07", [
    ["A GenTL camera backend", "Work began on a common native interface to GenICam cameras through vendor-supplied producers."],
    ["Resizable camera streams", "The live display gained adjustable window sizes and improved multi-camera rendering."],
    ["Scanning without hardware", "A scanning-device emulator made it easier to test the interface and scanning workflows."],
  ]),
  month("2026-05", [
    ["Relative stage moves", "Relative positioning was extended across stage controllers."],
    ["More reliable camera recovery", "Camera restart and DAQ trigger handling were improved for multi-camera rigs."],
  ]),
  month("2026-04", [
    ["A general autofocus handler", "Autofocus moved into a dedicated handler that works with different stage combinations."],
    ["Well scanning and focus maps", "Well and dish scanning gained per-region autofocus and interpolation workflows."],
    ["Stage orientation and stitching", "Orientation markers, stage alignment, and stitched image previews improved spatial navigation."],
    ["DMD pattern functions", "DMD stack mode and function-generated patterns became available in the interface."],
    ["Acquisitions with filter changes", "Repeated acquisitions could include changes to the selected filter."],
  ]),
  month("2026-03", [
    ["Camera-to-DAQ feedback", "Real-time camera measurements gained a path to trigger analog and digital DAQ outputs."],
    ["Feedback from a stream ROI", "The feedback workflow added stream-defined regions and selectable trigger metrics."],
  ]),
  month("2026-02", [
    ["High-throughput Kinetix recording", "A multithreaded acquisition path improved camera throughput."],
    ["Sutter MP285A support", "A Sutter stage controller was added to the motion-control options."],
  ]),
  month("2026-01", [
    ["Fast DMD pattern sequences", "Experiments explored switching multiple projected patterns within a single camera frame."],
  ]),
  month("2025-11", [
    ["Camera bit depth in the interface", "Camera readout depth became selectable in the UI."],
    ["More scannable devices", "Filter wheels, shutters, and modulators could be varied between acquisitions."],
    ["Load waveforms from MATLAB", "Saved waveform configurations became available to experiment scripts."],
  ]),
  month("2025-10", [
    ["Kinetix 8-bit recordings", "An 8-bit Kinetix mode was brought into Luminos and tested with real recordings."],
  ]),
  month("2025-06", [
    ["Motion in the live image", "A real-time temporal display highlighted changes between frames and made motion easier to see."],
    ["Saturation flagging", "The live stream gained work toward making oversaturated pixels visible."],
  ]),
  month("2025-05", [
    ["GPU-assisted analysis", "A GPU-based miniALI workflow became callable from Luminos."],
    ["Stream snapshots", "A keyboard shortcut made it possible to save an image from the live camera window."],
    ["Waveform concatenation", "Waveforms could be combined in time as well as through arithmetic operations."],
    ["Stage coordinates in microns", "Scientifica stage controls were corrected to use the units displayed in the interface."],
    ["DMD size detection", "DMD dimensions could be detected rather than assumed."],
  ]),
  month("2025-04", [
    ["Multi-round interface redesigned", "A new interface brought nested scans, previews, and cancellation together."],
    ["Scan device properties", "Multi-round experiments expanded to scan parameters across different device classes."],
  ]),
  month("2025-03", [
    ["Stage registration with AprilTags", "The stage could be registered to a printed tag for repeatable positions across sessions."],
    ["Remote processing", "A processing interface dispatched analysis to a local or another configured computer."],
    ["Analysis parameters from scripts", "The Processing tab could discover analysis functions and build controls for their inputs."],
    ["Scan and pattern previews", "The multi-round interface gained previews for stage positions and DMD patterns."],
    ["More waveform combinations", "Addition, subtraction, multiplication, and division broadened waveform composition."],
    ["Cancel a multi-round experiment", "The operator gained an in-interface way to stop a repeat acquisition."],
  ]),
  month("2025-02", [
    ["Online analysis pipeline", "A Python processing service was connected to acquisitions for motion correction and compression."],
    ["Analysis while acquiring", "New recordings could be queued for local or remote processing during a multi-round experiment."],
    ["A public-ready v0.4", "A cleaned release was prepared with the recent interface and acquisition improvements."],
  ]),
  month("2025-01", [
    ["Multi-round imaging", "The advanced imaging workflow was reorganized around repeated acquisitions and parameter scans."],
    ["Sharper autofocus metric", "Focus finding moved toward high-spatial-frequency image content rather than brightness alone."],
    ["MCM301 stage support", "A Thorlabs MCM301 motion controller was added."],
  ]),
  month("2024-12", [
    ["A new user manual", "The v0.4 manual brought setup and interface guidance together in one document."],
    ["Disk-space check", "Luminos began checking available storage before starting an acquisition."],
  ]),
  month("2024-11", [
    ["Histogram equalization", "The live camera stream gained a working equalized display."],
    ["Rotate and flip the field of view", "Camera images could be rotated or flipped, including on multi-camera rigs."],
    ["Autofocus between acquisitions", "Focus sweeps using z or XYZ stages were integrated into multi-round workflows."],
    ["Scan across devices", "Multi-round scans expanded to stage positions, multiple cameras, and multiple DMDs."],
    ["Synchronized camera triggering", "A generalized acquisition script brought camera triggering modes together."],
    ["Multi-camera ROI plots", "Live region-of-interest plots were extended to more than one camera."],
    ["An in-interface abort", "The operator gained a button to stop acquisitions and waveform runs."],
    ["Blank the screen", "Screens could be blanked during sensitive acquisitions."],
  ]),
  month("2024-10", [
    ["ROI-independent calibration", "Patterning transforms were revised to remain usable when camera ROI or binning changes."],
    ["DMD calibration interface", "A revised interface made calibration patterns and transform choices easier to select."],
    ["Safer instrument shutdown", "Closing the application began turning off configured light sources and shutters."],
  ]),
  month("2024-09", [
    ["Live image histogram", "A real-time brightness histogram became available in the camera stream."],
    ["Independent stream ranges", "Separate camera windows could keep their own fixed display limits."],
  ]),
  month("2024-08", [
    ["Ludl XY stage control", "XY stage control supported returning to the same field of view during an experiment."],
    ["Coordinating another microscope", "TTL synchronization connected Luminos to an external commercial microscope."],
  ]),
  month("2024-07", [
    ["Different rates on two cameras", "DAQ triggering was reworked to support two cameras running at different frame rates."],
    ["A more capable stream", "The live display gained an inverted color map, a color bar, fixed scaling, and distance measurements."],
    ["An initial setup manual", "A guide to using and configuring Luminos began to accompany the software."],
  ]),
  month("2024-06", [
    ["A new public release", "A refreshed Luminos release brought the current control software to more labs."],
    ["Long Kinetix recordings", "Continuous camera-buffer reading supported recordings beyond the earlier short buffer limit."],
    ["Drawn shapes for experiments", "DMD shapes drawn in the interface could be exported to MATLAB for scripted workflows."],
    ["Circle dimensions in real units", "DMD circle drawing gained unit choices based on image and calibration scale."],
    ["Binned camera snapshots", "Camera snapshots were updated to handle binning."],
  ]),
  month("2024-05", [
    ["Automatic AprilTag calibration", "Marker-based registration was implemented for DMD patterning."],
    ["Camera binning controls", "Camera binning became configurable from the interface."],
    ["Multiple DMD calibration", "Calibration work expanded to rigs using more than one DMD."],
  ]),
  month("2024-04", [
    ["Hadamard reconstruction", "MATLAB routines were added to reconstruct structured-illumination recordings."],
  ]),
  month("2024-03", [
    ["Automatic scanner calibration", "A point-based calibration routine made scanner registration faster and more repeatable."],
    ["Marker-based DMD registration", "QR-code registration was incorporated and tested as a step toward automated pattern alignment."],
  ]),
  month("2024-02", [
    ["Kinetix recordings", "The Kinetix camera acquired recordings through Luminos with internal and DAQ-synchronized triggering."],
    ["DMD pattern stacks", "Arbitrary patterns and stacks could be sent to the DMD for structured illumination."],
    ["Z-stage controls", "A dedicated z-stage device and interface supported positioning and jogging."],
  ]),
  month("2023-12", [
    ["Camera stability", "Camera thread-access issues encountered during setup were addressed."],
  ]),
  month("2023-11", [
    ["DMD control on another rig", "Pattern projection and waveform-driven light control were brought up on an additional microscope."],
    ["Faster camera adjustments", "The stream became more responsive to held keyboard controls."],
  ]),
  month("2023-10", [
    ["Kinetix live streaming", "The Kinetix camera began streaming through the Luminos camera interface."],
    ["Load an ROI from the stream", "Operators could use a region selected in the camera stream as the camera ROI."],
    ["Snapshots from the main page", "A camera snap control was added to the main interface."],
  ]),
  month("2023-09", [
    ["Patterning snapshots", "Snapshot access moved into the patterning workflow."],
  ]),
  month("2023-08", [
    ["Save scanner calibration", "Scanning-device calibration could be saved for later use."],
    ["Live and saved acquisition", "A simple acquisition workflow combined live viewing with recording."],
    ["Scanner snapshots", "The scanning interface gained snapshot support."],
  ]),
  month("2023-07", [
    ["Automatic patterning reference images", "A patterning tab could capture a reference image when none was available."],
    ["A general scanning device", "Confocal-specific naming gave way to a more general scanning-device model."],
  ]),
  month("2023-06", [
    ["Clearer acquisition notifications", "Camera acquisition and file-management feedback were improved."],
    ["Waveforms kept with the session", "Waveform state could be retained on the MATLAB side for acquisition workflows."],
  ]),
  month("2023-05", [
    ["DMD pattern stacks in the interface", "The browser interface gained support for writing a stack of patterns to a DMD."],
    ["A shared patterning model", "DMD, SLM, and scanning controls were reorganized around common patterning concepts."],
    ["DAQ and waveform control on another rig", "Luminos brought DAQ outputs and waveform control to an additional microscope."],
    ["A Kinetix camera class", "A separate camera implementation was developed alongside the existing Hamamatsu and Andor backends."],
  ]),
  month("2023-04", [
    ["Camera acquisition errors", "The acquisition path gained clearer error handling and fixes for camera failures."],
    ["Counter-input recording", "DAQ counter inputs could be recorded with experiments."],
  ]),
  month("2023-03", [
    ["Laser controls restored", "The laser control tab was brought back into the interface."],
    ["Faster waveform interaction", "Work on the waveform interface reduced interaction latency."],
  ]),
  month("2023-02", [
    ["Luminos and its new interface", "The project adopted the Luminos name as the JavaScript interface prepared to ship."],
    ["Synchronized camera and waveforms", "The new interface brought camera and waveform acquisition together."],
    ["Multiple cameras and DMDs", "Interface support expanded to rigs with multiple imaging and patterning devices."],
    ["DMD calibration in the browser", "Patterning calibration worked through the new interface."],
  ]),
  month("2023-01", [
    ["Stage controls in the new UI", "The browser interface gained a stage controller."],
    ["Connected laser controls", "Laser settings became available through the MATLAB-connected interface."],
    ["Scanning and patterning calibration", "Calibration controls were integrated into the new device tabs."],
    ["Guides for extending Luminos", "Documentation was added for building new features."],
  ]),
  month("2022-12", [
    ["Waveforms in the new interface", "The browser interface gained a working way to run waveforms."],
    ["Clock and trigger controls", "DAQ clock and trigger options became configurable from the UI."],
    ["Cobolt laser control", "A Cobolt laser controller joined the supported device classes."],
  ]),
  month("2022-11", [
    ["A browser waveform tab", "An early waveform tab was added to the new JavaScript interface."],
    ["Advanced waveforms", "Waveform controls continued to develop for more complex rigs."],
  ]),
  month("2022-10", [
    ["More waveform functions", "New waveform functions expanded the available stimulation patterns."],
  ]),
  month("2022-09", [
    ["Dual-camera acquisition", "A two-camera pipeline and DAQ triggering were brought up on a rig."],
    ["Camera readout modes", "Camera controls gained readout-mode selection."],
    ["Camera temperature controls", "The camera interface gained temperature read and set functions."],
  ]),
  month("2022-08", [
    ["Confocal acquisition", "Confocal controls and acquisition workflows were brought into working use."],
    ["Patterning and scanner snaps", "Snapshot workflows improved for patterning and confocal imaging."],
  ]),
  month("2022-07", [
    ["A two-camera interface", "The GUI gained support for displaying controls for two cameras."],
    ["Configurable camera emulation", "The emulated camera gained an adjustable frame rate and more efficient timing."],
    ["Independent stream windows", "Closing one camera stream no longer needed to close every stream."],
  ]),
  month("2022-06", [
    ["ALP 4.1 DMD controller", "A controller was added for another ViALUX DMD interface."],
    ["Camera ROI counts", "Low-level and MATLAB functions could return total counts across a selected region."],
    ["Calibration progress feedback", "A dialog made it clearer when a calibration transform was running."],
  ]),
  month("2022-05", [
    ["Sub-ROI coordinates", "The camera controller could return the position of a region selected in the stream."],
    ["More patterning waveforms", "Patterning work added waveform options and image inversion."],
  ]),
  month("2022-04", [
    ["Confocal safeguards", "Guardrails and scan waveforms were added to confocal control."],
    ["Direct-to-disk acquisition", "An acquisition application was developed to write without a RAM disk."],
  ]),
  month("2022-03", [
    ["TI DMD patterning", "Pattern projection began working with the Texas Instruments LightCrafter."],
    ["ROI plot scales", "Live ROI plots gained a vertical scale and grid lines."],
    ["Camera display thresholds", "Camera controls gained options for adjusting live display limits."],
  ]),
  month("2022-02", [
    ["Load image masks", "Patterning targets could be loaded directly from image masks."],
    ["A basic confocal workflow", "The first confocal acquisition workflow came together."],
  ]),
  month("2022-01", [
    ["Manual pulse waveforms", "A single-pulse waveform function was added for manually configured experiments."],
  ]),
  month("2021-12", [
    ["Confocal synchronization", "DAQ and confocal synchronization continued to be refined."],
  ]),
  month("2021-11", [
    ["A native DAQ controller", "A MEX-based DAQ implementation became functional."],
    ["Laser shutdown on exit", "OBIS lasers were set to turn off automatically when the application closed."],
  ]),
  month("2021-10", [
    ["Confocal reference images", "An ROI could be drawn using a confocal raster scan as its reference."],
    ["Stage and z-stack control", "Scientifica stage control and z-stack acquisition were brought into use."],
    ["Resample scan paths", "Point and curve ROIs gained controls for changing their sampling density."],
  ]),
  month("2021-09", [
    ["Synchronized confocal acquisition", "Waveforms and confocal scanning were brought together in one acquisition."],
    ["Curve ROIs", "The confocal interface gained curved regions and evenly spaced resampling."],
    ["A new waveform platform", "Work began on a more flexible waveform system."],
  ]),
  month("2021-08", [
    ["Confocal frame acquisition", "Confocal scanning began producing image frames."],
    ["Confocal user guide", "A guide was added for using the confocal interface."],
  ]),
  month("2021-07", [
    ["Live ROI plotting", "A real-time ROI plotter was added to the main tab."],
    ["Save and load DMD patterns", "DMD patterns could be stored and retrieved for later experiments."],
    ["Circle drawing", "The patterning interface gained a circle ROI tool."],
  ]),
  month("2021-06", [
    ["Confocal z-stacks", "Z-stack acquisition was added to the confocal workflow."],
    ["Automatic confocal logging", "The confocal device gained automatic logging."],
    ["Preset DMD patterns", "Additional projected patterns became available for experiments."],
  ]),
  month("2021-05", [
    ["Patterning metadata", "SLM and DMD state began being included with experiment metadata."],
    ["Waveform-only acquisition", "Waveforms could be run without a camera acquisition."],
  ]),
  month("2021-04", [
    ["Andor camera integration", "Andor camera control joined the instrument software."],
    ["DMD trigger waveforms", "A waveform generator was added for DMD operation."],
  ]),
  month("2021-03", [
    ["Interface and DMD software", "A new interface and updated DMD controls advanced the instrument-control workflow."],
  ]),
  month("2021-02", [
    ["OBIS laser control", "An OBIS laser class and the beginnings of a laser-control tab were added."],
    ["Nonblocking camera recording", "Camera recording moved onto a separate thread."],
    ["Waveform save system", "Waveform configuration and saving were integrated."],
    ["Live-stream color choices", "A color-palette switch was added to the camera stream."],
  ]),
  month("2021-01", [
    ["Camera release libraries", "Release camera libraries made it easier to run without a full Visual Studio installation."],
    ["Automatic camera mode", "Camera mode could be chosen based on the application's debug setting."],
  ]),
  month("2020-08", [
    ["High-speed camera tests", "MATLAB camera control was tested at up to 1,000 frames per second."],
  ]),
  month("2020-07", [
    ["A camera device class", "An early camera class established a common device interface."],
    ["Camera snapshots", "An initial snap function was added."],
  ]),
  month("2020-06", [
    ["Patterning device foundations", "Early DMD and SLM code was organized as the device model took shape."],
  ]),
  month("2020-05", [
    ["Project foundations", "The repository established an initial structure for cameras, DAQs, and patterning devices."],
    ["Early DMD control", "Existing DMD code and documentation were brought into the project."],
  ]),
];
