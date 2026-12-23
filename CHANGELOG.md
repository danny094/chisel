# Changelog

Internal builds carry a pre-release suffix (`0.40.0-dev.1`, `-dev.2`, …) and are never published.
A release drops the suffix; its section below becomes the GitHub release notes.

## Unreleased

### 0.44 development through 0.44.0-dev.29

This branch contains development source. The latest published package is [Chisel Core 0.43.0](https://github.com/danny094/chisel/releases/tag/0.43). Back up the project directory before trying the development build.

#### Groom and Sculpt tools in dev.29

- Plant seeded hair tufts on a saved Sculpt mask. Adjust brush size and density separately, shape a guide, influence nearby guides with falloff, or comb individual fibers across tufts. Preview changes and use Undo or Redo before applying.
- Apply saves native Blender Hair Curves with a Geometry Nodes evaluator. Regional remeshing checks root attachments and stops if a root cannot be safely rebound to its mask.
- Groom requires a compatible, unscaled base mesh without active modifiers. Attached hair blocks switching the skin to Edit. The preview supports up to 64 tufts and 10,000 fibers. Hair-to-hair collision and GLB hair export are outside this build.
- The Sculpt tools share curve picking and Parts row controls. Strand surface checks now live in a separate module.

#### Modeling and navigation

- Switch between Edit and Sculpt on the same compatible Blender mesh. Changing modes preserves the object and its topology. Resolve pending strokes before leaving Sculpt. Edit supports up to 20,000 points and rejects shape keys.
- Organize, isolate and protect face groups. Separate a group into a new part with a warning about open borders. Preview bevels on the full mesh, including affected neighbors, and choose Sharp or Arc for the inner miter.
- Preview Bridge between compatible rims. Use F to connect two points or close a valid three-edge boundary. Loose edges survive Edit saves. J still splits a face.
- Mirror uses Blender's evaluated geometry for preview and Apply. Enable Bisect explicitly to cut the source, use Flip to choose the retained side and set Merge Distance for the seam.
- Align selections to guides in orthographic views. Ruler units and grid snap steps are independent. Numeric moves respect active constraints. New primitives become the transform target.
- Copy and paste compatible objects or same-mesh Edit geometry inside a project. Edge-only paste creates independent edges. Right-drag pans the viewport. A stationary right click opens its menu on release.

#### Sculpt and Rig

- Start a blob at Blockout density, adjust its display color, MatCap or opacity, and move or uniformly scale a standalone blob in Object mode. Brushes pause at zero opacity.
- Brush Details and the radial menu share settings. Draw uses distance-based sampling and a steeper optional falloff. Crease offers Groove, Ridge and optional Fixed Depth for continuing a stroke. Stabilization starts off. Front-facing filtering uses normals and can still affect a hidden, similarly oriented surface.
- Paint and refine named masks per object. Enabled masks protect together, using the strongest weight at each point, including Blender's native mask. Highlighting, isolation and visual context are independent. The optional context strip cannot receive strokes.
- Organize parts in folders. Edit saved strands from Parts or start a new strand on a selected mesh or the free work plane. Check the target before merging.
- Rig Studio builds joint chains with Blender armatures and supports direct rotations and IK targets. Binding preview and local seam correction cover a single mesh and a two-bone hinge chain. GLB export works on a copy to protect source weights.

#### Join, Remesh and saving

- Join combines compatible parts in the active object's space. It keeps separate islands, loose edges and supported group and mask data. Editable attached strands block Join. Use a separate voxel remesh to fuse overlapping closed volumes.
- Voxel remesh now accepts compatible Edit and joined meshes. Chisel validates reprojected group IDs, materials, shading and island boundaries before saving. Unsafe transfers, vulnerable UVs, loose geometry and loss of small groups can block the operation.
- With protection enabled, global remeshing operates on free faces while retaining the protected boundary. A local remesh uses a selected hard mask and may require a one-time release. The regional limit is 240,000 triangles. A saved mask with protection off still blocks a destructive whole-mesh voxel rebuild.
- Applying a regional preview preserves transient vertex and edge selection flags. Stale previews and real data changes still stop Apply. Use Versions to restore a pre-remesh mesh.
- Version previews include saved polygon geometry. Failed project switches report the reason. Failed Sculpt saves restore the previous state when publication can be ruled out. Reopen the project if the save status is uncertain.

### Earlier fixes since 0.43.0

- Polygon Edit removes internal caps at fully welded extrusion joints. Saving a checkpoint now verifies Blender mesh synchronization and explains failures in the selected language.
- Bevel checks for collapsed faces at save precision and rounds bore entries with the current mesh normals.
- Plain hole stamping and single-screw openings preserve editable N-gons on suitable planar surfaces. More complex contours retain their triangulated fill.

## 0.43.0

- Model free meshes in Edit, move whole parts in Object, sculpt with brush protection and editable strands, or retopologize a reference mesh in Retopo.
- Start with a simple or subdivided primitive. Use numeric transforms, face groups, isolation and edge protection in Polygon Edit.
- Core serves its viewer dependencies locally. Optional MCP access now requires authentication, including on first start.
- Built-in image and 3D generation, model downloads and generator setup are temporarily excluded from Core. Back up older projects before opening them.

## 0.43.0-dev.104 (internal Core package)

### Viewer
- Serve three.js 0.160.0, OrbitControls, GLTFLoader, BufferGeometryUtils and three-mesh-bvh 0.7.3 from the extension. The viewer no longer fetches these modules from a CDN. Both MIT licenses and file checksums are included in `viewer/vendor/`.

## 0.43.0-dev.103 (internal Core package)

### Polygon Edit
- Tools → Face groups opens group assignment in Parts. Create groups, add or remove faces, isolate multiple groups temporarily, and preview a merge into an explicit target. Group changes reuse the existing cage and support undo.
- Protect selected edges and groups in the Edit cage. Bevel skips edges that touch protected endpoints. Excluding edges in a bevel preview changes only that bevel.

### Sculpt
- Mesh → Protective mask paints brush protection on the active sculpt mesh. Invert, clear, or hide its tint independently. This local mask ends on mesh reload, remesh, or leaving Sculpt.

## 0.43.0-dev.102 (internal Core package)

### Polygon Edit
- Show the singular selection count in German and English. Offer the J hint only when Tools offers Connect vertices.
- Translate the cleanup failure prefix while preserving the original error message.

## 0.43.0-dev.101 (internal Core package)

### Polygon Edit
- Tools → Dissolve Vertices removes selected two-edge points while keeping the incident faces and their group IDs. Branch points and protected edges remain intact.
- Dissolve faces optionally simplifies straight intermediate vertices on the selected region's boundary. Off by default. Both steps share one undo entry. Delete loose points is unchanged.

## 0.43.0-dev.100 (internal Core package)

### Polygon Edit
- Clarify Tools → Connect vertices (J). Require a unique shared face and a valid interior diagonal. Preserve vertex coordinates, face groups and the existing Knife and Retopo paths.
- Explain why cleanup keeps connected poles and boundary points or protected cut and mirror vertices when deleting loose points finds nothing eligible.

## 0.43.0-dev.99 (internal Core package)

### Polygon Edit
- Start with a single quad, a six-face cube or a 16-sided cylinder with one side band and two flat caps. Enable Pre-subdivide in Primitive to create the previous grid instead.
- Keep size, winding, face groups, pivot and framing in both variants. The choice affects only newly created parts in the current viewer.

## 0.43.0-dev.98 (internal Core package)

### Object Mode
- Reuse the temporary Edit row for whole-part Move, Rotate and Scale. Enter relative X/Y/Z distances in mm, angles in degrees or scale factors. Compose rotations in X, Y, Z order from the original pivot.
- Keep object selection, surface projection, gizmo drags and one object undo step per confirmed transform. Reserve space for the visible viewport menus in either mode.

## 0.43.0-dev.97 (internal Core package)

### Polygon Edit
- Re-select the initial readout when typing in a freshly focused quick field, including WebKit caret placement after a mouse click.
- Resolve the actual free loop-cut click against the cage even with a pending pointer frame. Keep legacy Retopo pointer handling.

## 0.43.0-dev.96 (internal Core package)

### Polygon Edit
- Edit the current Move, Rotate and Scale preview in X/Y/Z relative to the original selection. Apply rotations in fixed X then Y then Z order. Accept signed decimal input with period or comma and navigation-labelled keypad digits.
- Reuse the active extrusion, inset, bevel modifier and loop cut in a temporary viewport row. Confirming a bevel keeps its modifier editable.
- Add Move, Extrude and Loop Cut beside Select, Box and Knife. Show the box, loop cut, fill and replace artwork in their respective controls.
- Arm Loop Cut without using a stale hover. Select the new edges for G or G G immediately after a free cut.

## 0.43.0-dev.95 (internal Core package)

### Fixed
- Route the numeric keypad to an active Edit rotation, including navigation-labelled digits, decimal, minus and Enter.
- Draw the edges of Blender's actual bevel faces over the free Edit preview without changing cage hits.
- Choose a local X/Y/Z mirror plane through the object's own origin or a separate free part in Modifiers. Keep the preview transient, preserve the rotated part frame and check the reference revision on Apply.

## 0.43.0-dev.94 (internal Core package)

### Fixed
- Keep the free part's object pivot with its world-space mesh and use it for Object transforms, the gizmo and Edit mirror plane.
- Rotate a free Edit selection with R, the pointer and optional axis or degrees. Add explicit box selection by visible element IDs, with Shift to extend.
- Start the existing screw preview directly from the stamp panel without first cutting a hole.

## 0.43.0-dev.93 (internal Core package)

### Fixed
- Keep free Edit picking, snapping, selection and transforms on the base cage. Draw evaluated bevels separately and keep Retopo surface mapping intact.
- Keep modifier edges attached across polygon and screw patch compaction. Enable numeric transforms and polygon commands with visible or hidden bevels.
- Check local boundary constraints for Fill and Bridge, account for project precision, guard legacy paired rims and clear stale boundary hints. Reset idle tools on entry to Edit.

## 0.43.0-dev.92 (internal Core package)

### Fixed
- Free Edit mirror previews no longer write unfinished tool geometry, pair vertices or push undo steps. Explicit Apply appends a validated opposite half in one revision-checked operation. Preserve existing symmetry bindings.

## 0.43.0-dev.91 (internal Core package)

### Changed
- Split Edit and Retopo at project start and in the viewer. Free grouped polygon meshes and surface masks keep their stored geometry and IDs.
- Edit uses one base-boundary command for F and Tools. Allow a valid fill with mirror or an unambiguously mapped bevel preview. Retopo keeps its projected hover fill.

## 0.43.0-dev.90 (internal Core package)

### Fixed
- Object mode keeps the calibrated axis background. Reuse project textures on return to an axis and follow the snapped view during pan and zoom.
- Draw and pick both sides of open polygon sheets, including extrusion walls, while retaining depth testing outside X-Ray.
- Polygon Edit → Tools or F can fill one selected planar hole boundary or bridge matching open edges. Reuse correctly wound boundary connectors at the ends of a gap. Explain unsupported selections.

## 0.43.0-dev.89 (internal Core package)

### Added
- Edit and Sculpt share calibrated project references. Assign front, right, back, top or bottom, align by height or width and control visibility, opacity and locking per image. Axis views use a viewer-only background without moving the mesh or camera.

## 0.43.0-dev.88 (internal Core package)

### Added
- Polygon Edit → Tools → Replace previews a slotted screw or row of screws on a flat, convex free-space patch in one face group. Apply saves the shank openings and separate editable masks together. Edit Undo/Redo checks the affected records before changing the whole set.

## 0.43.0-dev.87 (internal Core package)

### Fixed
- Allow Poke and Stamp on unrelated free-space polygon faces. Remap surviving face and line rules after compaction and explain unavailable stamps in Tools.
- Accept numeric scale factors on free-space polygon selections away from protected planes and straight chains. Keep surface-bound editing and extrusion cancellation unchanged.

## 0.43.0-dev.86 (internal Core package)

### Fixed
- Extend Ctrl/Cmd-click paths from the last picked point or face, as for edges. A fresh click starts a new selection.
- Alt-click a cross edge in Face mode to select the quad strip, with Shift to add. Stop at non-quads or ambiguous junctions.

## 0.43.0-dev.85 (internal Core package)

### Fixed
- Keep the Edit mesh visible while waiting for the first Blender bevel preview.
- In edge mode, consecutive Ctrl-clicks (Command-clicks on Mac) extend the selected path from its last endpoint. Previously a closed ring could flip to the other side and lose earlier edges.

## 0.43.0-dev.84 (internal Core package)

### Fixed
- Edit uses the same camera controls as Object mode. Right-drag pans, middle-drag orbits, and a short right-click opens the tool wheel on release.

## 0.43.0-dev.83 (internal Core package)

### Fixed
- Free point drags use the same transform, magnet and auto-merge controls as G, including in X-Ray. Supersedes the internal dev.82 test build.

## 0.43.0-dev.82 (internal Core package)

### Fixed
- Edit draws face centres independently of rigid vertex markers. Left-drag stays in Edit on misses and moves free points in the view plane. The Sculpt picker explains Edit masks and allows returning without creating a blob.

## 0.43.0-dev.81 (internal Core package)

### Added
- Free polygon edits accept precise normal extrude and axis move distances in mm and unitless scale factors. Display measurements on demand or as a compact overview. Adjust the last simple normal extrusion before another edit.

## 0.43.0-dev.80 (internal Core package)

### Added
- Tools → Stamp shape previews a centered circle or rounded rectangle on a planar polygon patch. Cut an outline or remove its interior on the selected side only.

## 0.43.0-dev.79 (internal Core package)

### Added
- Polygon Edit → Tools supports dissolving a planar region in one group, poking selected faces and bridging two matching open borders. The same commands can be assigned to wheel slots.

## 0.43.0-dev.78 (internal Core package)

### Added
- Edit → Primitive creates a cube, open plane or capped cylinder, each with its own centered origin and persistent face groups.

## 0.43.0-dev.77 (internal Core package)

### Added
- Edit groups the existing selection commands under Tools. Customize the six right-click slots per browser, swap assignments or restore the defaults. Group selection stays independent.

## 0.43.0-dev.76 (internal Core package)

### Fixed
- Edit keeps all six right-click actions inside the wheel, including Split edges near viewport corners. Select group appears independently in the center.

## 0.43.0-dev.75 (internal Core package)

### Fixed
- Edit uses Cmd-click on Mac or Ctrl-click on Windows to select the shortest connected path between two vertices, edges or faces. Shift-click toggles individual elements. Alt-click selects a loop and releases the toolbar on mouse-up.
- Edit X-Ray shows both sides of the cage and dims the reference temporarily. Pick a covered face at its center dot, or select through with box and circle. Turning X-Ray off restores normal shading and depth checks.

## 0.43.0-dev.74 (internal Core package)

### Fixed
- Renaming, recoloring and moving masks now check the same revision as geometry edits. A stale viewer can no longer overwrite a joined mask by renaming it first. Reload older viewer tabs before editing.
- Sculpt keeps the saved strand and warns when the attachment cannot be verified. Brush transport follows the original triangles. Voxel remesh checks the previous surface along the strand and its mirror.
- A rejected or failed Sculpt remesh leaves the original mesh, pending strokes and saved version intact. The replacement is committed only after the checkpoint succeeds.

## 0.43.0-dev.73 (internal Core package)

### Fixed
- Face groups survive the Edit tools that rebuild faces: Bevel (its new rows get one new group, like the bevel modifier), Mirror sides, triangles to quads, n-gon fill and the shape cleanup. Before, a bevel or mirror reset every face of a polygon cube to no group.
- The German viewer translates the new messages for joining masks, undoing a join and face groups. The strand mirror option "Aus" reads "Off" in English, and the proportional radius uses a decimal comma in German.

## 0.43.0-dev.72 (internal Core package)

### Edit
- Select a shortest path across shared face edges with Ctrl-click or Command-click on Mac. Shift-click still toggles individual faces.
- Hide occluded control points from picking and selection by default. Enable X-Ray in Display or with Alt+Z for through-selection.
- Scale the selection around its center with optional X/Y/Z constraints. Toggle connected proportional editing with O for Move and Scale and scroll during the transform to adjust the radius.

## 0.43.0-dev.71 (internal Core package)

### Fixed
- In the idle Edit viewport, a short right click opens quick actions on release. Hold without moving to skip the menu, or drag to orbit.
- Drawing or extending a straight Sculpt strand across a curved surface now accounts for both endpoint normals and the depth of the surface. Ambiguous projection still blocks placement.

## 0.43.0-dev.70 (internal Core package)

### Fixed
- Joining masks starts a fresh edit history after confirmation. Object undo restores all original masks together. Stale queued geometry saves are rejected.
- Merging vertices preserves the group of each surviving face.
- Extrude and region inset reject pinched selections before creating walls that would share a non-manifold edge.

## 0.43.0-dev.69 (internal Core package)

### Fixed
- Object-mode mirroring preserves face groups. Joining keeps distinct groups and saves the target and source removal as one revision-checked change.

## 0.43.0-dev.68 (internal Core package)

### Fixed
- Hidden main meshes no longer block face selection on polygon cages. Polygon picking follows the visible front faces.

## 0.43.0-dev.67 (internal Core package)

### Fixed
- A starter cube now gets its own centered origin and is framed on creation, including in scenes with a reference mesh.

## 0.43.0-dev.66 (internal Core package)

### Added
- Start a free polygon cube in Edit with persistent face groups. Inset and Extrude create distinct groups for the rim and walls.

## 0.43.0-dev.64 (internal Core package)

### Added
- Sculpt Strand presets for repeated stitches, staggered zipper tooth pairs and domed studs, with adjustable spacing and size.

## 0.43.0-dev.62 (internal Core package)

### Added
- Sculpt strands can use round or surface-flat profiles and preview a separate mirrored half in base-local coordinates.

## 0.43.0-dev.61 (internal Core package)

### Changed
- Sculpt saves send only the points that moved since Blender last had them (point numbers + positions) instead of
  the whole mesh. A typical stroke on a 1 M point mesh sends ~60 KB instead of 16 MB. Applies to Save, switching
  parts, Remesh, Ball and Merge with unsaved strokes. Blender checks the point count, the point numbers and the
  numbers before writing.
- Sculpt requests get their own size limit (96 MB, the rest of the server keeps 18 MB); a request over the limit is
  answered with 413 and a clear message instead of "Bad JSON".
- The viewer sculpts meshes up to 3,000,000 points (was 1,000,000). Measured on an M4: 2.9 M points draw at
  ~74 fps while sculpting, load in ~6 s and save in ~5 s.

### Fixed
- On meshes of several million points the hit-test refit during a stroke took longer than its 150 ms interval and
  ran every frame. It now waits at least four times its own cost.

## 0.43.0-dev.60 (internal Core package)

### Fixed
- Strand meshes are no longer offered as Sculpt parts, and the server refuses to sculpt or remesh one: a strand
  follows its base object. Before, a strand could become the sculpt target, so only that tube over part of the
  base was editable and saving reported "No mesh object 'Strang 1 · …'".
- Remesh no longer produces meshes the viewer cannot load. The point estimate was a third too low (0.82 M
  estimated, 1.23 M made); it now matches Blender's voxel remesh, and a result over 1,000,000 points is refused
  with the mesh kept as it was. Merge uses the same estimate.
- A part that is already over the limit says to go back one step under Versions or remesh it coarser.

## 0.43.0-dev.59 (internal Core package)

### Fixed
- Neither Sculpt nor Remesh blocks the Strand tool any more. After a brush save or a remesh every strand of the
  object follows the surface: exact transport where the topology stays, otherwise the strand is projected anew
  (nodes and handles snapped to the nearest surface first when a bump grew past the projection's reach).
- A strand that still cannot follow only gives a warning. Opening Strand then starts a new strand instead of
  locking the tool on the stale one; selecting the stale strand says to use "+ New strand".
- The viewer takes the new surface key after a brush save, so Strand no longer reports an out-of-date Sculpt mesh.

## 0.43.0-dev.58 (internal Core package)

### Fixed
- Allow switching away from an untouched strand recovery preview while keeping explicit Save available.

## 0.43.0-dev.57 (internal Core package)

### Added
- Create and select multiple independent sculpt strands on one base object.

## 0.43.0-dev.56 (internal Core package)

### Fixed
- Preview recovery of an older strand when its exact surface and intervening brush checkpoints can be verified.
- Give Sculpt Remesh a clearly labeled entry in the studio header.

## 0.43.0-dev.55 (internal Core package)

### Fixed
- Keep strand controls attached through supported Sculpt brush saves and check them against the same surface snapshot used by the viewer.

## 0.43.0-dev.54 (internal Core package)

### Fixed
- Show a single active sculpt tool while editing a strand.

## 0.43.0-dev.53 (internal Core package)

### Fixed
- Show the original Strand icon and draw a lightweight, radius-aware volume while editing the curve.

## 0.43.0-dev.52 (internal Core package)

### Changed
- Refine Sculpt Strand dragging, the selected point's radius slider and the editable curve preview.

## 0.43.0-dev.51 (internal Core package)

### Fixed
- Restrict Strand surface hits to the same local distance window in the viewer and Blender.

## 0.43.0-dev.50 (internal Core package)

### Added
- Add the Sculpt Strand pilot with surface-bound Bézier handles, point radii, branching, local undo and a separate saved mesh.

## 0.43.0-dev.49 (internal Core package)

### Fixed
- Initialize a private, persistent MCP token before starting the server. Use a separate Viewer session and support a private token file in the stdio bridge.

## 0.43.0-dev.48 (internal Core package)

### Changed
- Build an installable Core package with the 60 existing MCP tools and the stdio bridge. The package leaves out generation, model binding and downloads, cloud providers, setup and the developer Python tool.
- Keep existing project data. For reference silhouettes, read a saved cache or use the existing local color rule.
- Keep full-edition sources intact. Reproduce this package with `python3 tools/build_core.py 0.43.0-dev.48` when the target ZIP does not already exist.

## 0.43.0-dev.47

### Fixed
- Translate the axis gizmo accessibility labels fully in the English viewer.

## 0.43.0-dev.46

### Fixed
- Translate missing English viewer labels, accessibility text and messages, and preserve user-supplied names when translating surrounding interface text.

## 0.43.0-dev.45

### Changed
- Use the approved Edit artwork for placement, tools, selection, bevel and form binding. Match the Parts tree and its row actions to the Edit palette, including hidden, locked and collapsed states.

## 0.43.0-dev.44

### Fixed
- Keep the Object-mode viewport fixed in size while the history dock expands into the scrolling page.
- Write SVG UV layouts directly in headless Blender.

## 0.43.0-dev.43

### Changed
- Remove the legacy tool rail from both studio layouts and place view shading in the display menu.
- Offer a right-click selection menu in idle Edit mode using the same context checks as the header. Keep modified right-click and modal cancellation on their existing paths.

## 0.43.0-dev.42

### Changed
- Give Object Mode the studio layout with a compact work-status menu, an overlaid Parts drawer, and the project dock below the 3D view. Keep the camera and viewport size when opening the dock.
- Open the existing read-only mask UV preview from Edit → Mesh, with the saved-mask scope and export choices visible.
- Preserve Blender selection and the active object across UV preview and export. Decline UV generation while Blender is in another native mode without changing it.

## 0.43.0-dev.41

### Fixed
- Keep read-only project navigation usable while WebGL is unavailable. Show the recovery notice above the project overview, and allow a manual redraw if a restored context failed to draw. Editing, saves and project switches stay paused until a new frame succeeds.

## 0.43.0-dev.40

### Fixed
- Pause 3D drawing and edit input when the browser loses WebGL. Keep the local scene, camera, undo and applied sculpt dabs in the tab. Abandon interrupted pointer previews without saving them, and resume after a new frame on the restored context.
- Release loaded model resources on model replacement, project close and late callbacks from old projects.

## 0.43.0-dev.39

### Added
- Viewer: a start screen after the Figma design "startscreen". Chisel opens on it once per browser tab; the CHISEL mark and "Projekte" in the top bar bring it back, Esc returns to the open project. Left: "Neues Projekt", "Vorhandenes öffnen …" (a .blend as a new project, or a Blender folder to link) and the time ranges (Zuletzt geöffnet, Gestern, Letzte Tage, Letzte Woche, Letzter Monat, Ältere Projekte, Archiv). Right: the projects as cards with the preview of their current step, below them the linked Blender folders.
- "Neues Projekt" asks where to begin: Edit / Retopo (edit studio), Sculpt (sculpt studio with its start card) or KI · Bild & 3D (the agent works). The project gets a free name ("Neues Projekt", "Neues Projekt 2", …).
- Linked Blender folders: they stay where they are; the folder view lists their .blend files and subfolders, a click on a file makes a project from a working copy, "Verknüpfung entfernen" forgets the folder.
- A card's ⋯ menu archives a project (hidden, back via "Archiv" → "Wiederherstellen") or deletes it after asking. The open project cannot be deleted; linked Blender originals are never touched.
- Server: `/api/start` (list, preview, archive, delete, link, unlink) in `start_routes.py`, the data in `project_shelf.py` (`start_shelf.json` in the projects folder: last opened, archived, linked folders).

### Changed
- The top bar's project list and the "Öffnen ▾" menu are replaced by "Projekte" and the open project's name; `topmenu.js` and the prompt for a project name are gone. The file chooser (`blendopen.js`) also picks a folder.

## 0.43.0-dev.38

### Fixed
- Viewer: the 3D view no longer turns black after switching modes. The render loop queued its next frame only at the end, so one failing step stopped drawing for good; the next resize then cleared the canvas until a reload. The next frame is now queued first, a failing step is reported once in the banner and the console, and a resize draws at once.
- Viewer: a lost WebGL context (Safari can drop it) is reported in the banner instead of leaving a silent black view.

## 0.43.0-dev.37

### Fixed
- Viewer: guide shortcuts work again. `guides/tool.js` only re-exported the typing check, so every key press outside mask editing threw "typing is not defined" and L no longer toggled the guide tool (broken since 0.43.0-dev.31).

## 0.43.0-dev.36

### Fixed
- Edit studio: icons of controls moved into the head bar, the Netz menu and the drawers keep a fixed size instead of filling their container (Punkt/Kante/Fläche were about 350 px wide, Netz icons about 300 px).
- Edit studio: the head bar stays on one line while drawing a plane (checked at 1920 and 1440 px width).
- Edit studio: the view fills the full height; the reserve for the hidden bottom dock no longer leaves an empty band below it.
- Edit studio: the shading buttons follow the height of the hint bar and no longer sit under it when the hints wrap.

## 0.43.0-dev.35

### Changed
- Edit/retopo studio on Mac: persistent origin, plane, ring and knife tools, context actions on valid selection, and an overlay drawer for parts, face binding, mask tools, guide preview and bevel modifiers. Mesh actions and view controls have separate menus. The existing modeling, modifier and guide geometry paths stay in use.

### Fixed
- Mesh output and leaving Full mode wait for successful mask saves. A rejected mask update no longer silently authorizes export or unlock.

## 0.43.0-dev.34

### Changed
- Sculpt V4 studio (Figma "Chisel · Sculpt V4", by Codex): while sculpting the window belongs to sculpting. Own head bar with the object's name, "Netz ▾" (Remesh: resolution, project details, "Neu vernetzen", key R), the mode in the middle, Rückgängig / Verwerfen / Fertig on the right. Left a fixed brush panel: size and strength, Aufbauen / Abtragen, X symmetry as a switch, and the eight brushes as large tiles with the approved V2 icons. "Teile ▾" opens a drawer over the right edge of the view (the view does not move): parts with "Aktiv" and a "···" menu (delete one; merge or delete the marked ones), Kugel (K) and Fäden (T). Status bar with LMT / Shift / Alt and "Striche noch nicht gespeichert". Without a mesh a start card picks an object or a new blob (Grob / Mittel / Fein kept). The app's top bar, rail, side column and dock rest while sculpting; other modes are unchanged.

## 0.43.0-dev.33

### Changed
- The viewer is ordered anew, so the 3D view gets the room and everything has one place:
  - Top bar: the project and one "Öffnen ▾" menu (new project, open a Blender file); the mode switch reads Agent | Ansehen | Bearbeiten. The green and orange banners are gone; the orange one comes back only when something needs attention (an older version shown, no model in Blender).
  - Left of the 3D view (Bearbeiten only): a tool rail like ZBrush with Objektmodus, Bearbeiten, Sculpt, Hilfslinien and Fäden, and next to it the tool column of the one in use (object tools, mask tools, brushes). It replaces the shelves that floated inside the view and the Sculptmodus button in the banner.
  - Right: one "Ebenen" card with the parts (objects; while sculpting the sculpt parts with marking and merging), under it masks and guide lines in Bearbeiten.
  - Under the 3D view: a dock with Verlauf (the scene and its steps), Referenzen, Notizen, Netz and KI (generators, folder scan, MCP endpoint). A click on the open tab or "einklappen" folds it and gives the view the height; tab and folding are remembered. The tabs count references and open notes.
  - The middle column (scene and history) and the side cards for mesh, generators, references and notes are gone; so is the old fold-to-the-edge rail.

## 0.43.0-dev.32

### Fixed
- Full Mode: the head bar (object / edit / sculpt / guide lines) covered the 3D view's own top row, so MatCap / Wireframe / Material / Light, reset view, Note, UV and Mark parts could not be clicked, and it ran under the axis gizmo. The head bars now sit below that row and end before the gizmo; the guide tool and the tool columns on the left start below whichever head bar is showing, also when it wraps into two rows on narrow windows.

## 0.43.0-dev.31

### Fixed
- After moving a slider (brush size, strength, opacity …) or clicking a tick, the keys stayed with it: the numpad moved the slider instead of turning the view, and brush keys, R, K, T, Del and the mask shortcuts did nothing. Sliders, ticks and buttons no longer count as typing (one rule for all shortcuts, core.js isTyping); when the mouse comes onto the 3D view such a control lets go of the focus, and a press on the 3D view lets go of any focus. Text and number fields keep their keys while you type.

## 0.43.0-dev.30

### Fixed
- Sculpt mode, Move brush with X mirror: a tear of long, stretched triangles where the brush and its mirror image overlap (near the mirror plane, off-centre when the object's origin is not in its middle). The overlapping points took the second pull only while their neighbours kept the first. Now both pulls are mixed and the point goes as far as the stronger weight: the strain is the same as without mirror (measured: at most 1.4 instead of up to 16.7), and the grabbed point follows the mouse exactly.

## 0.43.0-dev.29

### Fixed
- "Blender-Datei öffnen …" seemed to do nothing: the system file window opened behind the browser (Windows keeps windows started by a background program like Blender from coming to the front), and every click started another hidden one. Chisel now has its own file chooser in the viewer: recent folders, Documents, Desktop, Downloads and drives on the left, folders and .blend files (size, date) in the middle, a path field; double click or "Öffnen" makes the file a project, then the viewer shows the 3D view.
- The server reported version 0.43.0-dev.17 since that build; it now reads the version from the manifest.

## 0.43.0-dev.28

### Added
- Open your own Blender files: "Blender-Datei öffnen …" next to "+ Neues Projekt" shows the system's file window and makes the chosen .blend a new project (named after the file). The file itself is never written: Chisel saves the scene's paths absolute (textures keep loading) and works on its own copy. Agents: `project_open_blend(path, name?)`.

### Changed
- The viewer opens on the editing (Full Mode, object mode) when Blender has its window; the agent waits until "Agent arbeiten lassen" (or Watch). A mode chosen in the tab stays when the page reloads.
- Leaving Full Mode saves a step "Edited by you" only when the scene really changed (a fingerprint of objects, placement, modifiers, materials and points).
- Switching or opening projects works in Full Mode: changes are saved first, and Full Mode goes on in the other project.

## 0.43.0-dev.27

### Added
- Delete parts in Sculpt mode: right click on a part (on the model or in the parts list) -> "… löschen"; when it is marked, all marked parts go. Del deletes the marked parts. One step by you (the versions bring it back); their thread points and threads go along. When the part being sculpted is deleted, the next part takes over.

## 0.43.0-dev.26

### Added
- Threads: right click on a thread -> "Set Parent" makes it the main thread of its group (the others hang on it); on the main thread "Parent-Seite tauschen" chooses which end is fixed (marked with a wide ring). Click a thread to choose it (white halo), then G moves it and S makes it longer / shorter around its middle, like Blender (click confirms, Esc / right click cancels); X deletes it. Alt+drag a point moves just that end, onto another part or into space.

### Fixed
- In threads mode G, S and X no longer switch brushes or the mirror.

## 0.43.0-dev.25

### Added
- Threads in Sculpt mode (first version, button "Fäden" or key T): a simple parent system to connect and pose parts. Right click on a part -> "Verbinden (Faden)", then click the other part. Right click on a point -> "Erweitern" draws another thread out of it (into space: a free joint with a ring) or "Punkt löschen". Press and hold a point and drag up / down: its strength 0-100 % (the bigger the ball, the stronger). Drag a part to move it, Shift+drag turns it around its joint; connected parts go along by the strength of their points, multiplied along the way. Threads that hang together share a colour, the main thread is thicker; all drawn on top of the model at a fixed screen size. The pose goes to Blender as one step when the threads mode ends; the threads are kept per project in sculpt_threads.json and follow merges.

## 0.43.0-dev.24

### Added
- Parts in Sculpt mode (like ZBrush SubTools): "Kugel +" (key K) adds a ball with one press and drag on the form (a plain click: the size of the brush ring). Every ball is a part of its own with the point density of the part you sculpt, and you sculpt it right away. The parts list under the brushes switches the part you sculpt (unsaved strokes are saved first).
- Merge: Ctrl+click marks parts (in the list or on the model, they glow orange), right click -> "Verschmelzen" fuses them into one closed shell (holes closed, voxel remesh at the finest part's density, points pulled back onto the old surfaces but not onto a part's inside wall). The result keeps the name, place and material of the largest part. Each ball and each merge is a step of its own.

### Changed
- The brush shelf ends above the bottom bar and scrolls when it does not fit.

## 0.43.0-dev.23

### Added
- Remesh in Sculpt mode (like DynaMesh, key R or the button under the brushes): the whole object becomes an even net of the chosen resolution (voxels along the longest side), and you sculpt on. Holes are closed first, so an open mesh never loses its shell; with "Details" the new points are pulled onto the surface as it was, so the form keeps its detail. Unsaved strokes go along; the result is a step of its own. A resolution that would give more than 1 million points is refused with the largest one that fits. The object's own modifiers stay untouched.

### Changed
- Sculpt mode layout: the brush shelf always starts below the head bar, Remesh sits under the brushes, messages show in the bottom bar.

## 0.43.0-dev.22

### Changed
- Sculpting stays fluid on fine meshes: after each frame of dabs only the surface directions around the moved points are recomputed (same result as before), the points under the brush are looked up once per frame, the hit-test tree is renewed every 150 ms and fully at the end of a stroke. On a 164 k blob a frame takes about 1-2 ms instead of about 55 ms.

### Fixed
- The hit-test tree sorts the triangle list when it is built; sculpt data that keeps triangle numbers is now made after it.

## 0.43.0-dev.21

### Changed
- The sculpt brush ring lies on the form like Blender's: turned to the surface under the brush and as large as the brush really is there (an ellipse when seen from the side), with an inner ring for the strong middle. Orange builds up, blue carves, grey smooths; hidden beside the model and while the view turns.

## 0.43.0-dev.20

### Added
- The rest of Blender's numpad views, in every mode: 9 turns to the opposite side (also the way to back / left / bottom where the browser takes Ctrl+number for its tabs), 4 / 6 and 8 / 2 orbit in 15 degree steps, 5 switches orthographic / perspective.

## 0.43.0-dev.19

### Added
- Sculpt mode icons (24, in the Chisel clay style): the brush shelf, build up / carve and the Sculptmodus button show them; the rest (masking, strokes, falloff, alpha, resolution) wait for their tools.

## 0.43.0-dev.18

### Added
- Sculpt mode in Full Mode (button in the Full Mode bar, or "Sculptmodus" in the mode menu): brushes Draw, Clay, Crease, Inflate, Pinch, Flatten, Smooth and Move with size, strength, build up / carve and X mirror. The brushes run in the viewer on Blender's own points; "Fertig" writes them back as one step by you, "Verwerfen" leaves Blender as it was.
- New blob: an even icosphere (10 k, 41 k or 164 k points) as a lump of clay to start from; it stands on the floor next to what is already there.

## 0.43.0-dev.17

### Added
- Draw polygons in the reference parts dialog, move their corners and replace an existing part box. Saved polygons remain editable even when they currently cover no assigned pixels.

## 0.43.0-dev.16

### Fixed
- Reference parts respect the exact polygon outline. Only normal rectangles can catch nearby pixels. Ignore rectangles and polygons take priority inside their boundaries.

## 0.43.0-dev.15

### Added
- **Parts in a reference picture: the figure from BiRefNet.** When the TRELLIS backend is bound, its BiRefNet cut-out (inside the person's ComfyUI) finds the figure instead of the colour rule: black shorts and dark hair on a dark background and bright skin on a light one are no longer lost (test sheet with a dark-skinned man in black shorts: the figure was 80 % right with the colour rule; the shorts now belong to the pelvis). Computed once per reference (about 9 s, the first call after start up to 25 s) and kept as references/<rid>_alpha.npy, after that instant. Without BiRefNet the colour rule stays, and the answers say which one was used ("silhouette"). Test collection tests/refparts: eight sample sheets, the agent's first marking and BiRefNet masks as the yardstick.
- **Parts in a reference picture, after review:** a figure pixel far from every box now stays unmarked and is reported, instead of being given to the nearest part (a hind leg nobody boxed no longer becomes the tail); a box labelled "ignore" takes what it covers out (a paw hidden behind another leg, a shadow) and is shown dotted grey in the viewer. Dark dents at the outline (the shadowed fur under a wolf's snout) count as figure when they are only a little off the background; gaps that show the background itself (between fingers, under a table) stay open. The code is split into small modules (refparts/: mask, assign, outline, sheet, picture).
- **Parts in a reference picture (step one of building a model part by part from a view sheet).** An agent or the person says where the views are on a sheet (front, side, back, three-quarter, top, bottom, or a detail panel that shows one part: a hand, a head, a paw, a table top) and puts one box per part (head with neck, torso, pelvis, arms, hands, legs, feet; for animals head, neck, torso, tail, legs, paws; for tables top, apron, legs). Chisel finds the figure itself (everything that is not the plain background, dark creases closed) and gives every figure pixel to the smallest box that covers it, so the outlines follow the picture, not the boxes; a polygon separates parts that overlap in a view (an arm in front of the body). Pieces of a neighbouring figure that a view box cuts are dropped. Checks: left/right against the view (a front view shows the figure's left on the image's right), parts not marked in a human front or back view, figure far from every box. New tools reference_parts_view (the picture with a pixel ruler and the shapes Chisel found), reference_parts_set and reference_parts_get; references_list names the marked parts. In the viewer every reference has a "Teile" button: the picture tinted by its parts with the boxes on top, which can be moved, resized, relabelled, deleted or drawn new and saved (stored as the person's). Nothing is done in 3D yet. Tested on the creature A-pose sheet (30 parts in 3 views) and a sheet with a man, a wolf, a table and detail panels (42 parts in 11 views).
- **Net from a guide line (like RetopoFlow's "Strokes" and Blender's Grid Fill).** The properties of the selected guide line have a section "Netz aus der Linie" with only two sliders: "Breite" (narrow to wide) and "Maschen" (coarse to fine), both scaled to the model; the rows across follow from them so the quads stay about square. An **open line** makes a strip along it (side: left, both, right). A **closed line** fills its inside: with four sharp corners a grid between them (a Coons patch, opposite sides with the same number of pieces), a round or free line the classic circle fill (one ring of quads along the line, a square grid inside), relaxed and laid onto the model. A yellow preview shows the net on the model while the sliders move. "Netz anlegen" adds it to the selected mask as one undo step, or makes a new mask in the chosen folder. A net laid next to a mask shares the points it lands on (like Blender's Auto Merge) and turns to match the mask's face direction; a mirrored line on one side gets its mirror image. The strip's sideways direction comes from the model normal averaged around each cut and kept on one side, so a crease in a scan does not flip it.

- **Double click on a guide line adds a point there**, like Illustrator's pen on a path. It lands on the grid line of the net preview that meets the line, is smooth when the piece it splits is round, and is saved like any other point (Ctrl+Z removes it again; lines with connected endpoints work too). Every point of a guide line is now a grid point of the filled net: the pieces between them get their share of the grid, so moving a point carries its grid line along.

- **"Nähte angleichen"** (under "Ordnen"): the chosen mask and the shown masks next to it get the same points along their borders, like two meshes welded at a seam. Border points up to 40 % of an edge from a neighbour's border go onto the neighbour's nearest border point (each used once), else onto its border edge, where the neighbour gets a point; neighbour points on the chosen mask's border edges are put into those edges too. Then the faces at the seam become quads again (n-gons filled, triangle pairs joined). Mirror partners are paired afterwards; every changed mask gets its own undo step. On the user's head masks: gaps of up to 7.4 mm closed (forehead ↔ sides: 6 → 24 shared points), the 5-, 6- and 7-gons are gone; where one side had one point more, a triangle stays.
- A new net from a guide line joins the neighbouring masks right away (tick box "An Nachbarmasken anschließen", on by default): a line drawn along an existing mask's border gives a net that shares its points (17 shared, no gap, in the test).

### Fixed
- **object_transform could not turn generated models.** glTF imports (every 3D generator) rotate in quaternion mode, where Blender ignores the Euler angles the tool set: the call reported success, scene_inspect showed the new angle, but the model stayed as it was (and apply_transform baked nothing). The tool now switches such objects to XYZ (keeping their orientation) before setting the angles, and scene_inspect reports the rotation Blender really uses.
- **Image studio showed the wrong picture.** Picture numbers (i0001 …) count per project and a deleted number was given again; the open viewer page kept every picture under its address, so a new picture showed an old, deleted one (or the same number from another project) until the page was reloaded. The viewer now asks for each picture with its creation time in the address, the server lets only such addresses be cached, and a deleted number is never given again (images/last_id.txt).
- "Nähte angleichen" leaves no triangles: triangles in a quad net come in pairs, and one walks face by face (each triangle + quad re-split as the better shaped quad + triangle) to its partner, where the two become a quad; a triangle without a partner walks to a border that touches no other mask and becomes a quad there with one more border point. Walks are at most six faces long (a long walk left a zigzag of skewed quads across the forehead). No point moves except the added border points. On the user's head masks: 8 + 8 + 8 non-quads (triangles, 5-, 6-, 7-gons) → none, all seams shared without gaps.
- A mirrored net puts only its border points onto the middle line; an inner point near the middle stays on its side (pulled onto the middle it made two faces lie on each other there).
- Every guide line's net becomes a mask of its own, named after the line ("Stirn", "Augenbraue" …) and with its own colour, so the parts can be told apart. Before, the first net's mask stayed chosen and every further line was added to it. Adding to the chosen mask is now a tick box ("An … anfügen"), which goes back off after use. Without a chosen folder the net goes into the chosen mask's folder, else the first folder.
- A filled guide line whose side has a notch no longer grows flaps over the line: the first grid folded over the notch and the folded points were laid onto the temple. The inner points are now relaxed in 40 rounds instead of 10, the directions for laying them onto the skin are renewed as the net unfolds and lean on the whole net's direction, and a hit further than about one mesh step away is not taken. Points of a mirrored line on the middle stay exactly on X = 0, so the two halves share them at every mesh size (a seam opened at fine settings). Checked with the user's forehead line at 35, 25, 15 and 10 mm: no flaps, no seam, no point under the skin at 25 mm and coarser.
- A closed guide line with more than four sharp corners (a notch, points on the middle line) is filled with an even grid between its four main corners (the four furthest apart along the line) instead of the circle fill, whose few large inner faces sank under the forehead. The net is laid onto the model's outer skin along its own normal, seen from outside: on a scan with inner layers the closest model point was up to 2 cm under the skin (40 of 289 points on the head's forehead; now none).
- The net preview of a closed guide line no longer floats over or sinks into the model: its points along the line are laid onto the model (the guide line rests on the high spots like a ruler and runs straight through a curved forehead, up to 13 mm off). The preview no longer draws lines through the model either; where a coarse net spans a sharp crease, its edges dip under the surface exactly as the created mask will (finer "Maschen" closes those gaps).
- G/E in a mirrored mask on a scan no longer locks ("Bewegung gesperrt · An Main Mesh"), which made the magnet look as if it ignored the mirror side. Two causes: the mirror partner went to the exact mirror position, which on a scan that is not perfectly symmetric floats a little beside the model, and stored mask points are rounded to 0.1 mm, so landing exactly on one counted as leaving the model. Now the partner is laid onto the model on its own side and, while the magnet holds a target, lands on the matching point there; landing on a target may keep the 0.1 mm rounding. Checked on the head: a point and its partner land exactly (0.000 mm) on the target and its twin, from either side.
- A net from a mirrored guide line that touches the middle (an edge on X = 0) is mirrored too: its points on the middle line go exactly onto X = 0 and both halves share them, like Blender's Mirror with Clipping. Before, only nets lying wholly on one side got a mirror image.

## 0.42.0

### Added
- **Inset Faces (I), like Blender's.** The chosen faces shrink inwards and a ring of quads fills the gap: together as one region (only its rim gets a ring), or with I I every face on its own ("Individual"). It starts at 0 mm; the mouse sets the width, Shift finer, typing a number sets it in mm (the numpad does not change the view meanwhile). The width is "even" as in Blender, corners included, also across a fold. The new inner corners keep the binding of the corner they came from (on the model, Glatt, in a protected plane, free, on the middle line); a ring inside a protected plane or a free face belongs to it too. A mirrored mask insets its mirror image; afterwards the inner faces are selected. A button in the tool shelf starts it as well; it has its own icon (`inset`). Checked against Blender's `bmesh.ops.inset_region` / `inset_individual` on eleven cases (one face, blocks, an L, a whole grid, across a fold, individual, an n-gon, a triangle): same points, faces and positions to the micrometre.
- **E extrudes the whole selection, like Blender's "Extrude Region".** Several border edges at once (a chain shares its new corners, separate edges each grow a quad), chosen points (their border edges), and whole faces: the region's rim gets copies and walls, the faces move onto the copies and the old ones are gone, as in Blender. In point and edge mode, faces whose corners or edges are all chosen extrude as a region. A mirrored mask extrudes its mirror image too; a middle corner gets one copy on the middle line. Afterwards the copy is selected in the current mode; Esc restores the old selection. Checked against Blender's `bmesh.ops.extrude_face_region` / `extrude_edge_only` on seven cases (one face, a block on the border, a whole grid, a single plane, a border chain, separate edges, region plus edge): same points, faces and positions.
- Choose Plane or Rings in the empty mask editor and before placing the first draft point or ring.
- The Bevel modifier preview draws and picks the evaluated mask. Surviving cage elements can be selected and moved. Apply the modifier to edit newly generated geometry.
- **"Automatisch verbinden"** uses the scene's Blender Auto Merge distance on the final cage coordinates of G/E. Intentional cuts stay separate. The white ring follows the applied displacement after surface binding; the yellow diamond marks the snap target.
- **"Netz aufräumen"** preserves clean corners and narrow faces. It removes exact duplicate points, duplicate polygons and zero-area collinear faces. Smoothing remains a separate gesture.
- **"Frei im Raum" for a whole mask.** A tile under "Form → Ganze Maske" models the mask freely in space, like a mesh in Blender: no tool lays its points onto the model (G/E with or without axis, extrude, knife, loop cut, bevel, "Gegenseite angleichen", object mode moves), new points sit on the edges they cut, and "Netz erzeugen" only subdivides it (no projection, no smoothing onto the model). The magnet still snaps when used; "Exakt" / "Glatt" lay chosen faces onto the model once, on request. It wins over "Glatt". Stored per mask as `space: true`, undoable; Edit Mode tints such a mask green. The tile has its own icon (`bind_space`).
- **Binding "Glatt" for masks.** In "Form", the face binding now has three tiles: **Exakt** (on the model with every bump, as before and still the default), **Glatt** (on a smoothed copy of the model, so a mask on a lumpy scan follows its shape, not every dent) and **Frei**. "Glättung" (mm) sets how large the ignored bumps may be. The smoothed model is Taubin smoothing (keeps the size of the form, open borders stay); the viewer and Blender (`surface_smooth.py`) compute it alike, so "Netz erzeugen" lays the net onto the same form the viewer shows. Stored per mask as `smooth: {mm, iter, points}`; the points follow edits, a new point between smooth points becomes smooth, undo, bevel "Anwenden", duplicate and join keep it. Edit Mode tints smooth faces blue and free faces violet. The "Glatt" tile has its own icon (`bind_smooth`).
- **Bevel as a modifier.** Ctrl+B no longer bakes the rounding into the mask. It marks the edges with a width and segment count, like Blender's Bevel modifier with limit method "Weight", and the cage stays sharp. Blender computes the rounding (`bmesh.ops.bevel`) for the orange preview, for "Netz erzeugen" and for "Anwenden", so all three agree. The new "Modifier" section lists each bevel with an eye (preview on/off; "Netz erzeugen" skips hidden ones), width, segments, a click to select its edges, "Anwenden" (asks first, then the bevel faces become free cage faces) and ✕. Ctrl+Shift+B keeps the old bevel on the form. The edges follow their points through edits, undo, duplicate and join.
- **"Gerade" box in the mask bar.** It finds the flat parts of a mask on the model, previews them and, after "Übernehmen", turns them into protected planes. Planes within 5° of X/Y/Z are aligned exactly if the model allows it, and creases between two planes become straight. A region counts as flat only if the model under it bends by less than "Knick" (default 3°) and deviates by less than "Abweichung" (default 0.3 mm). Roundings, cylinders and bevel faces stay as they are. Turning the box off releases the planes onto the model. While the box is on, faces drawn later are sorted in on saving: a new face joins a neighbouring plane if the model under it, or the face as drawn, lies in that plane; other flat new faces may form planes of their own; the rest stays organic.
- When every point of a protected plane or straight chain moves along an axis, the plane travels with it (G Z lifts a whole flat panel). A crease shared with a plane that stays behind must stay on that plane.
- During extrusion in a chosen P plane, press R and pick a cage edge to move at 90 degrees to it. The existing magnet can set the stop along that line.
- During G on one surface-bound mask vertex, press F and choose X/Y/Z to pull along the connected surface. The magnet pauses during this gesture.
- During G or E, press P and pick a planar cage face to move parallel to it. The selection keeps its offset from the reference and supports point, edge and face snapping.
- Mask Edit Mode shares a transform magnet between G and E. Snap to a visible cage vertex, edge or face from the closest selected vertex or a custom base (B), with optional global axis locking. Ctrl temporarily inverts the magnet. Confirming a transform preserves separate vertices.
- Explicit mask face attachment to the main mesh or free space, protected planar regions and straight edge chains. Planarization previews the target and asks before moving a shared border. The generated mesh keeps shared edges connected.
- **Split selected mask edges.** In edge selection mode, split an unbranched interior path from boundary to boundary on an unmirrored mask. Both banks keep their positions and stay separate after saving and making a mesh. Undo restores the original topology in one step.
- **Shortest path in mask Edit Mode.** Click a starting point, edge or face. Hold Ctrl+Shift and hover to preview the shortest connected path, then click to select it in the current mode. Disconnected islands leave the selection intact. Edge and face selections keep their exact elements, while G moves their shared vertices only once.
- **Connected guide endpoints (Full mode).** Ctrl-click an open guide endpoint to start a line with a shared corner. Moving that corner updates both lines. Ctrl+Z undoes a confirmed move in one step. Each line keeps its own surface or free-space mode. Ordinary snapping still copies a position.
- **Rigid faces for hard surfaces (Full mode, "Rigid" panel).** "Make flat" lays the chosen points (or the whole
  mask) onto one plane, the best fit or square to X / Y / Z, and from then on they belong to that plane instead of the
  model: moving them slides them in the plane, and points a loop cut, knife, bevel or extrude makes between them become
  rigid too, so the side of a gun stays flat on a lumpy scan. "Back onto the form" makes them organic again. Rigid
  points are drawn blue; a mirrored mask mirrors the plane. Grab / rotate / scale, mirror, duplicate and join in object
  mode carry the planes along. "Make mesh" puts the net's points of a rigid face exactly onto its plane (not onto the
  model, not smoothed). Stored per mask as `rigid` (plane index per point) and `planes` (`{o, n}`).
- **UV view next to the 3D view (Full mode), like Blender's "UV Editing".** The UV button (or U) splits the view:
  on the left the masks unwrapped by Blender (every mask its own island, the mask borders are the seams, packed into
  0..1), each island in its mask's colour. Pointing at an island lights its mask up in the 3D view and shows its
  folder path; a click makes it the mask being edited; the chosen mask is outlined. The layout is Blender's own
  ("Unwrap", angle based); after edits "Unwrap again" asks Blender again.
- **Export UV.** Writes the masks with their UVs as GLB, OBJ (with MTL) or FBX, one material per mask named after its
  folder path and in its colour, an "ID" colour attribute for an ID map, and the UV layout as a picture (PNG in
  Blender with its window, else SVG), to the project's exports folder; the UV view offers each file as a download.
  New endpoints: `/api/masks/uv` (read only), `/api/masks/uv/export`, `/api/exports/<file>`.
- **Mask points snap onto guide lines.** While moving a point (G, dragging), extruding or placing the corners of a
  new mask, guide lines count as snap targets like other masks: their corner points and the line itself, curves
  included, and the mirror copy of a mirrored line. Like Blender's "Face Project" and Maya's Quad Draw, the spot on
  the line goes onto the model along the view ray: the point sits exactly under the line as you see it and stays on
  the form (a guide line rests on the high spots like a ruler and floats over dips, so its exact position would lift
  the mask off the form). Hold Shift to put the point exactly on the line instead. Hidden guide lines are no
  targets; Ctrl still moves without snapping.

### Fixed
- The English viewer no longer shows German leftovers: the G/E feedback line ("Magnet on · Closest · X · Distance to target"), the key line (In this plane, Invert magnet, Pick a base point, Edge slide), Bevel / Inset / Loop Cut status, shape rule and binding messages, the Modifier panel, the Straight box, guide line angles and a few older texts. A status joined with " · " that has no translation of its own is now translated part by part. New table `i18n_masks2.js`; checked with the string scan of the whole viewer and in the running viewer.
- A new Bevel modifier (Ctrl+B) starts at 0 mm and grows with the mouse. It used to start at 15 % of the edge length, which on narrow faces asked for far more than fits. Re-editing an existing bevel keeps its width.
- When the faces leave less room than requested, the bevel status shows the width Blender really made ("2.24 mm (Maximum; angefordert 15.00 mm)"), and the mouse shrinks it from there at once instead of after a dead stretch. Blender reports the made width per modifier (`widths`); the stored width stays the requested one.
- The bevel preview no longer freezes during a continuous drag: one Blender evaluation runs at a time, an answer for older values of the same Ctrl+B is still shown, and the next one asks for the newest. Esc, Enter, undo or another mask drop late answers of the ended draft.
- Faster mask redraws and hover: old view materials are disposed only after the new ones were drawn, so WebGL keeps its shader programs (0 instead of 100-190 relinks per drag), and picking reads the canvas rectangle once per pick instead of once per projected point.
- Two mask points on the same spot (a split edge, two corners snapped together) were drawn apart by a display lift ("Abstand"): each was lifted along its own face's normal, so a corner of two faces at 90° opened into a wedge (1.41 mm per mm of lift) although the data and Blender had them on one spot. Points on one spot now share one normal; checked on a copy of the real mask: 0 mm apart at 0, 1 and 2 mm lift.
- Snapping G/E onto a point with a locked axis takes only that axis of the target (like Blender), so the point could stay beside the target without any hint. The bar now says how far it stays beside it ("nur Z vom Ziel übernommen, 2,24 mm daneben"; pressing the axis key again frees it). Checked by coordinates: without an axis the point lands exactly on the target (0 mm, also on the server); with Z only Z changes. The transform preview (target diamond, landing circle) is measured from its own layer, which removes a 1 px offset from the viewport border.
- In an orthographic axis view the folder origin markers filled the whole screen, and the checks whether a mask point is hidden behind the model had become far too lenient. Sizes and tolerances that follow the camera distance now also follow the field of view (`fovScale` in scene.js).
- "Frei" showed a preview with 0 moved points and nothing changed visibly. It now applies at once with a message, and free faces are tinted in Edit Mode.
- G or E with an axis (X/Y/Z), with or without the magnet, moved every point of the selection back onto the model on its own, so the two points of an extruded edge could end up several millimetres apart along the axis. A point now goes back onto the model sideways only and keeps its exact coordinate along the axis, so an edge snapped to a point arrives level. Where the model offers no place at that height (pulling Z across a flat top), it lands on the nearest model point as before.
- **G and E with X/Y/Z on the model no longer lock.** Points, edges and faces move along the chosen axis and each point lands back on the model, as in Blender's face projection. Points on the mirror middle stay on it. Only protected planes, straight edges and shape rules still block the move.
- Fixed axis-constrained G on rounded surface coordinates and unstable mouse input when looking along the motion axis. The status identifies a blocking constraint and shows the distance for depth drags.
- **Bevel at an opening.** Both strips share their outer corner across the three surrounding faces, including at a recessed wall or a triangulated neighbor. This removes the original point left in a corner fill face.
- **Mask bevel offset.** Drag from the starting pointer, hold Shift for fine adjustments, or press B to type millimetres. The preview shows the effective offset when geometry limits it.
- **Mask bevel corners.** Edge-mode bevel uses the explicit selection and its mirror partners. Bends in regular quad grids share one miter across both strips.
- **Masks:** quick consecutive edits, including G followed immediately by Undo, each synchronize their geometry with Blender.
- Duplicating a mask while the mask list reloaded could put the copy in the list twice, and moving the copy right
  after (Blender's Shift+D) then moved a stale object.

### Changed
- In mask Edit Mode the points of the edited mask show only when selecting points, like Blender; in edge and face mode they no longer distract. The other masks' points stay (snap targets).
- **Axis views are orthographic**, like Blender's Auto Perspective. After a click on the axis gizmo the view is parallel (a 1° field of view from far away, the same part of the model in view), so edges one behind the other cover each other exactly and the magnet no longer picks a back corner that perspective moved next to a front one. Zoom and pan keep it; rotating away goes back to perspective. The masks' pull toward the camera keeps its size in millimetres.
- **Mask editor with icons.** Head bar, tool shelf and mask panel use clay icons (32 × 32 SVG, `iconset.js`, drawn by `icons.js`): Punkt / Kante / Fläche, Magnet, Spiegeln and Gerade are icon switches like Blender's header toggles, the tools in the shelf and the Modifier row (eye, Anwenden, ✕) have icons, every panel section has one. "Flächen und Kanten" becomes "Form": Flächenbindung (An Main Mesh / Frei) and Lokale Form (Planarisieren, Gegenseite angleichen, Zielebene) as icon tiles, "Ebene schützen", "Kante gerade", "Formregel lösen" and the settings of "Gerade" under "Erweitert". "Ordnen" holds Netz aufräumen, Vierecke bilden and Pole zeigen as tiles. The object-mode tools (Auswählen, Verschieben, Drehen, Skalieren, Duplizieren, Spiegeln) use the same icons, and so does the guide line button (Hilfslinie). All buttons keep their ids.
- **"Planarisieren" works like Blender's Flatten.** It moves the chosen faces into one plane and no longer protects that plane, so G and E along X/Y/Z move single points of it freely again. "Ebene schützen" still adds the protection on purpose.
- Move the shared mask-edge projection next to the other projection functions.
- New mask drafts start with mirroring off. Four-point masks and two-ring masks show a preview and commit with Done or Enter.
- **Masks: extrude (E) can be locked to an axis, like G.** While pulling a new edge out, X / Y / Z lock the pull onto
  that axis (again = free) and show the axis line; the key line says so. Good for straight parts such as a gun's
  slide or a roof edge.

## 0.41.0

### Added
- **Masks: bevel (Ctrl+B), like Blender's edge bevel.** Mark edges and press Ctrl+B: every marked edge becomes a
  strip. The mouse sets the width (further from the middle = wider), the wheel (or + / −, or a digit) the number of
  segments; the mask shows the result live, a click or Enter keeps it, Esc or a right click goes back. It behaves like
  Blender's bevel and was checked against it on the same nets: the width is measured square to the edge and limited
  for all copies alike ("Clamp Overlap"), the rows run straight, parallel and evenly spaced along the form, an open
  path end fans the rows into one point, rows that run to the border or around a ring stay all quads, border edges
  are not bevelled. Mirrored masks bevel both sides.
- **Masks: Quadrangulate (like Maya).** A new button under "Tidy up": n-gons and triangle pairs become quads. Where a
  quad carries extra points on one side (what a loop cut limited to marked faces leaves next to it) it gets a clean
  transition with a row of inner points: only quads for an even number of points, exactly one triangle for an odd
  number. With points marked it works only there, and it never runs a cut on through the mesh. "Fold" sets how far
  two triangles may be bent and still become one quad.
- **Masks: Check panel (like Maya's Cleanup).** A tick per check with its live count: n-gons, triangles, dented
  faces, faces without area, tiny edges, very thin quads, poles and edges with 3+ faces. "Show hits in the net" marks
  them red and follows your edits; "Repair" fixes the fixable ones in one undo step. With points marked it checks and
  repairs only there.
- **An automatic check that the viewer draws masks exactly as Blender has them** (`tests/mask_parity_test.py`). It
  adds test masks with the awkward cases (bent quads and n-gons, mirrored masks, shared borders) to a headless test
  server, opens the real viewer in a headless Edge/Chrome and compares every vertex it draws with the mask objects
  Blender reports (new read-only endpoint `/api/masks/blender`), both ways, to 0.001 mm.

### Changed
- **Masks: loop cut like Blender (Ctrl+R).** The ring under the mouse shows as evenly spaced yellow lines first; the
  wheel (or + / −, or a digit 1-9) sets how many cuts, a click or Enter cuts, Esc or a right click cancels. The
  number is remembered. When faces are marked, the ring stays inside them; their neighbours get the new points on
  the shared edge, as in Blender.
- **The viewer shows masks exactly as Blender has them.** Masks were drawn as a smooth, curved skin with every point
  laid onto the model again and lifted along its normal; on a sharp bend (the round edge of a roof) that bent
  straight edges into arcs, dipped the net under the model and made dents and steps at the border that Blender does
  not have. Now the viewer draws the stored points with flat faces, splits quads and n-gons exactly like Blender
  (including its float precision), and keeps the net visible only through "In front of the form", which moves along
  the view rays and changes nothing on screen. Measured against the mask objects exported from Blender: identical
  to 0.00003 mm.
- **Loop cut and knife previews lie on the drawn net**, not on the model underneath.
- Masks get one consistent normal side per connected piece; on a rounded edge neighbouring normals pointed up to 173
  degrees apart before, which also misplaced points made by loop cut and bevel.

### Fixed
- **Ctrl+B never opens the browser's bookmarks**, wherever the focus is. A tick box that kept the focus after a
  click no longer swallows the editor's shortcuts.
- **Saving the project file no longer fails on a brief Windows lock** (another program reading `state.json` for a
  moment): the swap is retried for up to a second.

## 0.40.0

### Added
- **Object list** in the viewer: hide an object in the viewer only (Blender stays unchanged, the agent sees it
  as `hidden_in_viewer` in `scene_inspect`), or delete it as a new step "Deleted by you". The step before brings it back.
- **Version outliner**: versions are now a column right of the 3D view, one row per step. Milestones show a
  thumbnail, their steps fold out below. Toggle between "Milestones" and "All steps".
- Rows of steps that added objects carry an eye (hide in the viewer) and a bin (delete as a new step).
  Rows whose objects are all hidden or deleted fold away into "n hidden · Show".
- Each checkpoint records its visible objects and the ones it added.
- **Scene panel**: the shown version, its objects and the history sit together in one panel right of the
  3D view, like an outliner. Objects and history rows use the same eye and bin buttons in one column.
- **Fold cards to the edge**: Mesh, generators, references and notes fold away with the arrow in their header.
  A folded card shows only as a tab at the right window edge; a click brings it back. Remembered per browser.

- **Guide lines** (Full Mode): draw lines on the model like the pen in Illustrator (click = corner, drag = curve,
  Shift = 45°, click on the start = closed). Global per project, in their own "Guide lines" group above the
  origin folders, with eye, lock, rename and delete. "On surface" or "Free in space", mirrored across X if
  wanted. Agents read them with the new tool `guides_list`.
  "On surface" runs straight through the points and only rises where the form sticks out above it, bridging
  dents instead of following every wobble; hidden parts show faintly through the model.
- **Guide line properties**: a card under the layers for the selected line: name, colour (presets or your own),
  course, mirror, closed, lock, and every straight piece with its exact tilt and direction (Blender frame).
  Typing an angle or pressing X / Y / Z aligns the piece exactly. While drawing, X / Y / Z lock the next piece
  onto an axis, Shift snaps to an angle grid (5-90°), and the angle and length show live.
- **Moving guide points like in Blender**: click a point to choose it, G moves it (or the whole line when no point
  is chosen), X / Y / Z lock the move to an axis, typed digits give the exact distance in metres, Enter or click
  keeps it, Esc or right click puts it back. The chosen point's coordinates can be typed in the properties.
  Ctrl+click on a point starts a new line exactly there; Entf deletes the chosen point.
- **Snapping** for guide points: setting or moving a point clicks in when its piece is within 3° of
  upright, level or a direction along X / Y (each on its own, so it works on round forms too); the snapped piece
  shows in mint and the readout says so. The angle step is yours to set in degrees (1-90, default 90; upright,
  level and X / Y always count). A point also lands exactly on another guide point (any line, its mirror image,
  or an earlier point of the line being drawn) when it comes within a few pixels, so lines can be joined.
  "Snap: Angles [deg] Points" sits in the head bar and in the properties, on by default.
- **FLUX.1 [dev] / [schnell] in the Image tab**: as separate files (model as .safetensors or quantised .gguf,
  T5-XXL + CLIP-L text encoders, the FLUX.1 VAE `ae.safetensors`), so FLUX.1 LoRAs from Civitai work. A .gguf model
  needs the ComfyUI-GGUF custom node; the model list says what is missing. CFG is the FLUX guidance here (3.5).
  Not in the download list: FLUX.1 [dev] is under a non-commercial license.
- **LoRA trigger words**: every LoRA in the Image tab shows its trigger words as small chips (click = put into the
  prompt) and where they come from: guessed from the training captions in the file, written into the file, your own
  (pencil: type them, "Automatic" goes back), or Civitai. "Compare triggers" looks each LoRA up on Civitai by its
  SHA-256 checksum and takes the creator's official words plus a link to the page; only the checksum is sent, never
  the file, no account needed, and only when you click. Switching a LoRA on puts its words in front of the prompt,
  switching it off takes out exactly what was put in (can be turned off). Agents get `trigger_words` in `image_models`.
- **From masks to a game asset with the existing tools**: `mask_densify` joins several masks (`masks` or a whole
  `folder`) into ONE net. Points you snapped together are welded, the borders between the masks stay where you drew
  them, and every face remembers its mask. Gaps where masks were not snapped are reported.
  `texture_bake` takes a `source`: color, details and roughness of the original are baked onto the light net
  (a net finds its original by itself; ambient occlusion is off by default there, as generated textures are
  shaded already). `normal_bake` also finds the original of a net, and no longer hides it.
  `masks_list` reports how much of the model's outer surface the masks cover (inner walls of double-walled
  generated models do not count) and where larger unmasked areas are, so an agent asks instead of silently
  leaving the bucket out.

### Changed
- **Masks: the Move tool with its gizmo, like Blender.** Choosing "Move" in the tool strip (Edit or Object Mode)
  puts arrows in Blender's axis colours (X red, Y green, Z blue) and a white ring on the selection or the chosen
  masks. Drag an arrow to move along that axis, the ring to move freely; letting go keeps it. A line in the axis
  colour shows a locked axis. G in Edit Mode now also locks X / Y / Z, and a locked axis in both modes follows
  where the mouse ray passes the axis line, so it also works when the axis points away from you.
- **Masks, Edit Mode: Ctrl+click adds to the selection** (and takes out again), like Shift+click. Growing the
  selected border edge up to the cursor moved to Ctrl+right click, as in Blender.
- **Masks: snapping always wins, like Blender's "Closest".** One snap for every move in Edit Mode: dragging a
  point, G, dragging an edge or face and E. The moving point nearest to a target ON SCREEN lands exactly on it;
  with several points moving, the rest keep their distance. Targets are the points of all visible masks (own ones
  merge on drop) and the border edges of the others, points with a small head start. Before, a selection, G and
  dragged edges or faces did not snap at all, the model under the cursor decided first (at a roof edge the ray hit
  the wall behind, so a point next to the target on screen stayed far from it), and own points beat nearer ones of
  other masks. Points already shared with a moving point are no targets, so a shared border does not stick.
  Hold Ctrl to move without snapping.
- **Masks: Object Mode and Edit Mode, like Blender.** Outside editing, a click on a mask in the 3D view or its
  row only chooses it (orange outline, the active one lighter); Shift or Ctrl+click adds or removes one, A chooses
  all, Alt+A none, X deletes the chosen. Tab (or a double click) edits the active mask, Tab again goes back with it
  still chosen. A card for the chosen masks makes ONE welded mesh from all of them ("Netz erzeugen") or deletes them.
- **Masks: Object Mode and Edit Mode you can see and switch, like Blender.** A mode menu at the left of the head bar
  (or Tab) switches; each mode has its own tool strip and key line. Object Mode works on whole masks: G move, R rotate,
  S scale (X / Y / Z lock an axis; afterwards every point lies on the form again, like a Shrinkwrap), Shift+D
  duplicate, Ctrl+M mirror across X, M move to another folder, Ctrl+J join the chosen masks into the active one
  (snapped points become one), Ctrl+Z undoes these steps. As in Blender, a mask moved this way does not drag a
  neighbour along: a snapped seam opens.
- **Edit Mode selects by point, edge or face** (1 / 2 / 3, or the buttons in the head bar). Chosen edges and faces
  show orange, the one under the mouse in mint; dragging an edge or face moves it, X deletes only the chosen edges
  or faces and keeps points another face still uses. The other masks fade back while one is edited. The digits no
  longer pick tools: the tool strip has Select, Move (G), Rings, Knife (K), Smooth and Fill hole (F).
- Mask knife: dragging now gives ONE straight piece from where you pressed to where you let go (the end snaps
  to a point or edge like a click) instead of following every wobble of the hand. Click, drag, click again to
  chain straight pieces; Enter cuts.
- **Masks: "Display" in the mask card** sets how the net sits over the form, remembered per browser. "In front of
  the form" (0-10) pulls the drawing toward the camera like the offset of Blender's Retopology overlay: same size
  and outline, but bumps of the model no longer cover it. "Distance" in mm also lifts it along the form like a
  shell. Display only: the points, snapping and "Netz erzeugen" are unchanged.
- On wide screens (from 1200 px) the viewer is one screen like an app: the page no longer scrolls, the 3D view
  fills the height, and the scene panel and the side panel scroll on their own. The mouse wheel beside the view
  moves only the settings under it. Narrow windows keep the flowing page.
- `asset_generate` without a location places the new model to the right (+X) of what is already in the
  scene instead of on top of it.

### Fixed
- Masks snapping onto another mask landed "somewhere in the form": points of the other mask hidden behind something
  (the edge of a roof under the next mask) were neither shown nor offered, so the snap took some other point or
  edge instead, or one on the back of a thin part that only looked close on screen. Snapping onto another mask now
  works like snapping onto an own point, only without merging: the other mask's point nearest IN SPACE to where your
  point sits on the model wins, within about 14 pixels, whatever lies in front of it and from wherever the camera
  looks.
- Two masks sharing a point still overlapped: the point was stored once, but each mask drew it along its own
  normal and lifted it by its own amount, so at a crease (roof under a beam, normals 50-80 degrees apart) the same
  point showed up 2-3 mm apart, and the border between two shared points ran apart by as much (11 px close up).
  A shared point is now drawn by both masks at one spot (the model's closest point, its normal, one common lift),
  so a border between two shared points is one line in both masks. The other mask is redrawn as soon as a point
  snaps onto it or leaves it, and the yellow ring shows that spot.
- A project's model could vanish after Blender restarted: when Blender sat on its startup scene (cube, light,
  camera) instead of the project, leaving Full Mode, "Save version" or an agent's step saved that startup scene as
  the project's newest state, and switching projects wrote it over the old project's scene file. Chisel now marks
  the scene it opens or starts and saves nothing into a project that Blender is not showing. The Chisel panel then
  says so and offers "Load project" (the last state comes back) or "Use this scene" (the current scene becomes
  the next step); agents get the same reason as an error, before they change anything.
- **Autosave and always the project on start**: every two minutes, when something changed, Chisel saves the
  project's scene (its working file, not a version), so a crash or a quit without saving loses at most two
  minutes. Starting Chisel always brings its project into Blender, whatever was open before: a startup scene or
  a saved file closes without asking; a scene with unsaved changes asks first "Save it?" (to its own file, or to
  `_gesichert/` in the projects folder when it never had one).
- Full Mode kept showing an older model: a version you had looked at stayed in the viewer while Blender moved on
  (even after the model was gone from Blender), so masks were drawn on something Blender no longer had. Full Mode
  now always shows the current state, says so in its banner when you look at an older version ("Show current
  state"), and warns when Blender holds no model for masks to lie on.
- Masks followed every dent of the model: on a generated model (TRELLIS) the white lines and the coloured fill
  wobbled with each bump, and editing got slower with every face (each redraw laid thousands of samples onto the
  model one by one). Now only your points lie on the form; faces and edges are a smooth skin through them that
  follows the rounding of your net, not the bumps. Where a bump rises above it the net shows faintly through.
  Redrawing a mask of 180 faces went from 46 ms to 4 ms while dragging and from 120 ms to 5 ms after each step,
  and no longer grows with the number of faces as before.
- Guide lines: clicking a line or its white points did nothing once the tool was off; a click on a line now
  selects it, its points can be chosen and moved (G, X / Y / Z) with the tool on or off.
- Enter did not finish a line after clicking an option such as "Mirror X" (the checkbox kept the key).
- "On surface" lines floated beside their own points; the line now starts and ends exactly at them.
- "On surface" lines bulged away from the mesh near edges and lips: an overhang above the line counted as a
  high spot. The line now only rises where it really runs inside the form, and stays straight everywhere else.
- Guide lines: "Done" (and L) threw away a line being drawn instead of keeping it. A line now ends whenever you
  want, after one piece or many; Enter with only the first point set takes the point under the cursor.
- A click beside the model while drawing a guide line now says so instead of silently setting nothing.
- The "You" author badge was not translated to English.
- English and German throughout again: the mask editor's Object Mode, the move gizmo, the key line, the
  folder menu and many of its messages stayed German in the English viewer, and new server messages (masks to a
  net, guide line limit, LoRA compare, "not the project's scene") stayed English in the German one.
  New guide lines are called "Line 1, 2, …" in English, like new masks.

## 0.39.2

Last public release.
