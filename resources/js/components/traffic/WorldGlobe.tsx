import { Canvas, type ThreeEvent, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import {
    AdditiveBlending,
    BackSide,
    CanvasTexture,
    Color,
    DoubleSide,
    type Group,
    type Mesh,
    type MeshBasicMaterial,
    Quaternion,
    SRGBColorSpace,
    Spherical,
    Vector3,
} from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
    DARK_PALETTE,
    LIGHT_PALETTE,
    MAP_SUBJECTS,
    type MapPalette,
    type MapSubject,
    markerScale,
    PULSE_MS,
    type TrafficMarker,
} from './world';
import { OUTLINES } from './outlines';

export interface GlobeCommand {
    id: number;
    kind: 'zoom-in' | 'zoom-out' | 'reset';
}

export interface GlobePoint {
    lat: number;
    lon: number;
}

interface WorldGlobeProps {
    markers: TrafficMarker[];
    subject: MapSubject;
    dark: boolean;
    /** Where the globe faces at first and after a reset. */
    focus?: GlobePoint;
    rotating: boolean;
    command: GlobeCommand | null;
    onHover: (marker: TrafficMarker | null) => void;
}

const TEXTURE_WIDTH = 4096;
const TEXTURE_HEIGHT = 2048;
const MIN_DISTANCE = 1.7;
const MAX_DISTANCE = 4.5;
const ROTATION_SPEED = 0.7;
const HOME_DISTANCE = 3;
const INDONESIA: GlobePoint = { lat: 8, lon: 112 };

function positionOnSphere(lat: number, lon: number, radius: number): Vector3 {
    const phi = ((90 - lat) * Math.PI) / 180;
    const theta = ((lon + 90) * Math.PI) / 180;
    return new Vector3().setFromSphericalCoords(radius, phi, theta);
}

function drawWorld(palette: MapPalette): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = TEXTURE_WIDTH;
    canvas.height = TEXTURE_HEIGHT;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;

    const x = (lon: number) => ((lon + 180) / 360) * TEXTURE_WIDTH;
    const y = (lat: number) => ((90 - lat) / 180) * TEXTURE_HEIGHT;

    ctx.fillStyle = palette.ocean;
    ctx.fillRect(0, 0, TEXTURE_WIDTH, TEXTURE_HEIGHT);

    ctx.strokeStyle = palette.grid;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let lon = -180; lon <= 180; lon += 15) {
        ctx.moveTo(x(lon), 0);
        ctx.lineTo(x(lon), TEXTURE_HEIGHT);
    }
    for (let lat = -75; lat <= 75; lat += 15) {
        ctx.moveTo(0, y(lat));
        ctx.lineTo(TEXTURE_WIDTH, y(lat));
    }
    ctx.stroke();

    ctx.fillStyle = palette.land;
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'round';
    for (const outline of OUTLINES) {
        ctx.beginPath();
        for (let i = 0; i < outline.length; i += 2) {
            ctx.lineTo(x(outline[i]), y(outline[i + 1]));
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
    }
    return canvas;
}

function Earth({ palette }: { palette: MapPalette }) {
    const maxAnisotropy = useThree((state) => state.gl.capabilities.getMaxAnisotropy());
    const texture = useMemo(() => {
        const map = new CanvasTexture(drawWorld(palette));
        map.colorSpace = SRGBColorSpace;
        map.anisotropy = maxAnisotropy;
        return map;
    }, [palette, maxAnisotropy]);
    useEffect(() => () => texture.dispose(), [texture]);

    const glowUniforms = useMemo(() => ({ tint: { value: new Color(palette.glow) } }), [palette]);

    return (
        <>
            <mesh>
                <sphereGeometry args={[1, 96, 96]} />
                <meshStandardMaterial key={texture.uuid} map={texture} roughness={0.95} metalness={0} />
            </mesh>
            <mesh scale={1.13}>
                <sphereGeometry args={[1, 64, 64]} />
                <shaderMaterial
                    key={palette.glow}
                    side={BackSide}
                    transparent
                    depthWrite={false}
                    blending={AdditiveBlending}
                    uniforms={glowUniforms}
                    vertexShader="varying vec3 n; void main() { n = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }"
                    fragmentShader="uniform vec3 tint; varying vec3 n; void main() { gl_FragColor = vec4(tint, pow(clamp(-n.z, 0.0, 1.0), 2.5) * 0.9); }"
                />
            </mesh>
        </>
    );
}

function Marker({
    marker,
    busiest,
    color,
    onHover,
}: {
    marker: TrafficMarker;
    busiest: number;
    color: string;
    onHover: (marker: TrafficMarker | null) => void;
}) {
    const rings = useRef<Group>(null);
    const { position, orientation } = useMemo(() => {
        const point = positionOnSphere(marker.lat, marker.lon, 1.004);
        return {
            position: point,
            orientation: new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), point.clone().normalize()),
        };
    }, [marker.lat, marker.lon]);

    useFrame(() => {
        const age = marker.pulsedAt === null ? PULSE_MS : performance.now() - marker.pulsedAt;
        const strength = Math.max(0, 1 - age / PULSE_MS);
        rings.current?.children.forEach((child, index) => {
            const ring = child as Mesh;
            const phase = (age / 1800 + index / 2) % 1;
            ring.visible = strength > 0;
            ring.scale.setScalar(1 + phase * 3.2);
            (ring.material as MeshBasicMaterial).opacity = strength * (1 - phase) * 0.8;
        });
    });

    const show = (event: ThreeEvent<PointerEvent>) => {
        event.stopPropagation();
        onHover(marker);
    };

    return (
        <group position={position} quaternion={orientation} scale={markerScale(marker.count, busiest)}>
            <mesh onPointerOver={show} onPointerOut={() => onHover(null)}>
                <circleGeometry args={[0.05, 24]} />
                <meshBasicMaterial color={color} transparent opacity={0.18} depthWrite={false} />
            </mesh>
            <mesh position-z={0.001}>
                <circleGeometry args={[0.019, 24]} />
                <meshBasicMaterial color={color} />
            </mesh>
            <group ref={rings} position-z={0.002}>
                {[0, 1].map((index) => (
                    <mesh key={index} visible={false}>
                        <ringGeometry args={[0.021, 0.025, 40]} />
                        <meshBasicMaterial color={color} transparent depthWrite={false} side={DoubleSide} />
                    </mesh>
                ))}
            </group>
        </group>
    );
}

function CameraRig({ rotating, command, home }: Pick<WorldGlobeProps, 'rotating' | 'command'> & { home: Vector3 }) {
    const { camera, gl } = useThree();
    const controls = useRef<OrbitControls | null>(null);
    const goal = useRef<{ distance: number; home: boolean } | null>(null);

    useEffect(() => {
        const orbit = new OrbitControls(camera, gl.domElement);
        orbit.enableDamping = true;
        orbit.dampingFactor = 0.06;
        orbit.enablePan = false;
        orbit.rotateSpeed = 0.55;
        orbit.zoomSpeed = 0.6;
        orbit.minDistance = MIN_DISTANCE;
        orbit.maxDistance = MAX_DISTANCE;
        orbit.autoRotate = true;
        orbit.autoRotateSpeed = 0;
        // The wheel scrolls the page; zooming uses the buttons or a pinch.
        const letPageScroll = (event: WheelEvent) => {
            if (!event.ctrlKey) event.stopImmediatePropagation();
        };
        gl.domElement.parentElement?.addEventListener('wheel', letPageScroll, { capture: true });
        const cancelGoal = () => {
            goal.current = null;
        };
        orbit.addEventListener('start', cancelGoal);
        controls.current = orbit;
        return () => {
            gl.domElement.parentElement?.removeEventListener('wheel', letPageScroll, { capture: true });
            orbit.dispose();
        };
    }, [camera, gl]);

    useEffect(() => {
        if (!command) return;
        const from = goal.current?.distance ?? camera.position.length();
        const factor = { 'zoom-in': 0.78, 'zoom-out': 1.28, reset: HOME_DISTANCE / from }[command.kind];
        goal.current = {
            distance: Math.min(MAX_DISTANCE, Math.max(MIN_DISTANCE, from * factor)),
            home: command.kind === 'reset',
        };
    }, [command, camera]);

    useFrame((_, delta) => {
        const orbit = controls.current;
        if (!orbit) return;
        const ease = 1 - Math.exp(-delta * 5);

        if (goal.current) {
            const current = new Spherical().setFromVector3(camera.position);
            current.radius += (goal.current.distance - current.radius) * ease;
            let remaining = Math.abs(goal.current.distance - current.radius);
            if (goal.current.home) {
                const target = new Spherical().setFromVector3(home);
                const turn = Math.atan2(Math.sin(target.theta - current.theta), Math.cos(target.theta - current.theta));
                current.theta += turn * ease;
                current.phi += (target.phi - current.phi) * ease;
                remaining += Math.abs(turn) + Math.abs(target.phi - current.phi);
            }
            camera.position.setFromSpherical(current);
            if (remaining < 0.004) goal.current = null;
        }

        const speed = rotating && !goal.current?.home ? ROTATION_SPEED : 0;
        orbit.autoRotateSpeed += (speed - orbit.autoRotateSpeed) * (1 - Math.exp(-delta * 2.5));
        orbit.update(Math.min(delta, 0.1));
    });

    return null;
}

export default function WorldGlobe({
    markers,
    subject,
    dark,
    focus = INDONESIA,
    rotating,
    command,
    onHover,
}: WorldGlobeProps) {
    const palette = dark ? DARK_PALETTE : LIGHT_PALETTE;
    const { color, label } = MAP_SUBJECTS[subject];
    const home = useMemo(() => positionOnSphere(focus.lat, focus.lon, HOME_DISTANCE), [focus.lat, focus.lon]);
    const busiest = Math.max(1, ...markers.map((marker) => marker.count));

    return (
        <Canvas
            dpr={[1, 2]}
            flat
            gl={{ antialias: true, alpha: true }}
            camera={{ position: home.toArray(), fov: 42, near: 0.1, far: 20 }}
            aria-label={`Globe ${label}, bisa diputar dengan drag`}
            role="img"
        >
            <CameraRig home={home} rotating={rotating} command={command} />
            <ambientLight intensity={dark ? 1.7 : 2.8} />
            <directionalLight position={[-3, 3, 4]} intensity={dark ? 1.8 : 0.8} />
            <Earth palette={palette} />
            {markers.map((marker) => (
                <Marker
                    key={marker.countryCode}
                    marker={marker}
                    busiest={busiest}
                    color={palette[color]}
                    onHover={onHover}
                />
            ))}
        </Canvas>
    );
}
