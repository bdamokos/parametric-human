import { BoxGeometry, Color, CylinderGeometry, Float32BufferAttribute, Group, LatheGeometry, Mesh,
  MeshStandardMaterial, Quaternion, TorusGeometry, Vector2, Vector3 } from 'three';
import { loft } from './flatware.mjs';

function dish(bowl, segments) {
  const shape = bowl
    ? [[0, 0], [52, 0], [60, 4], [85, 24], [102, 57], [101, 59], [98, 59], [82, 27], [55, 7], [0, 7]]
    : [[0, 0], [81, 0], [101, 5], [132, 16], [133, 18], [131, 20], [95, 9], [73, 7], [0, 7]];
  const geometry = new LatheGeometry(shape.map(([r, h]) => new Vector2(r / 1000, h / 1000)), segments);
  const plate = new Mesh(geometry, new MeshStandardMaterial({ color: '#e3e3d6', roughness: .25 }));
  const rim = new Mesh(new TorusGeometry(bowl ? .099 : .131, .0011, 6, segments),
    new MeshStandardMaterial({ color: '#327578', roughness: .27 }));
  rim.rotation.x = Math.PI / 2;
  rim.position.y = bowl ? .059 : .020;
  plate.add(rim);
  plate.receiveShadow = true;
  return plate;
}

function portion(width, color, segments) {
  const food = new Group();
  const sections = [-.5, .5].map(x => [x * width, .009, .012]);
  const body = loft({ sections, roundness: .45 }, segments).rotateZ(-Math.PI / 2);
  const colors = [], base = new Color(color), crust = new Color('#763520');
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const browning = Math.max(0, p.getY(i) / .009) ** 4;
    base.clone().lerp(crust, browning).toArray(colors, 3 * i);
  }
  body.setAttribute('color', new Float32BufferAttribute(colors, 3));
  const fillet = new Mesh(body, new MeshStandardMaterial({ vertexColors: true, roughness: .55 }));
  fillet.castShadow = fillet.receiveShadow = true;
  food.add(fillet);
  for (const x of [-.24, .16]) {
    const mark = new Mesh(new BoxGeometry(.0017, .00035, .016),
      new MeshStandardMaterial({ color: '#4b2011', roughness: .75 }));
    mark.position.set(width * x, .009, 0);
    mark.rotation.y = .3;
    food.add(mark);
  }
  return food;
}

// Everything in this group is measured from the tabletop, including the
// portion being lifted. A backward seek can put it straight back on the plate.
export function placeSetting(course, bite, segments) {
  const { servings, width, bowl } = course;
  if (!Number.isInteger(servings) || servings < 1 || servings > 32) throw RangeError('Expected 1 to 32 servings');
  const table = new Group();
  table.add(dish(bowl, segments));
  const food = bowl
    ? new Mesh(new CylinderGeometry(1, 1, 1, segments), new MeshStandardMaterial({ color: bite.material.color, roughness: .21 }))
    : new Group();
  food.name = 'remaining';
  table.add(food);
  const lifted = bowl ? bite : portion(width * (course.sliced ? .86 : 1), bite.material.color, segments);
  lifted.name = bite.name;
  const holder = bite.parent, anchor = bite.position.clone();
  if (!bowl) {
    // Keep every grill mark in place as the next piece becomes the one
    // on the fork. Only pre-sliced portions start with a visible gap.
    for (let i = 1; i < servings; i++) {
      const piece = lifted.clone();
      piece.name = '';
      food.add(piece);
    }
    bite.geometry.dispose();
    bite.material.dispose();
    bite.removeFromParent();
  }
  table.add(lifted);
  const pose = new Quaternion(), point = new Vector3();
  return {
    table,
    apply({ meal, eaten }) {
      table.position.fromArray(meal.table);
      const { x, shift, take, remaining, step, pin, compression = 0 } = meal;
      if (bowl) {
        const height = .007 + .040 * remaining / servings;
        const radius = height < .027 ? .055 + (height - .007) * 1.35 : .082 + (height - .027) * .5;
        food.scale.set(radius, .002, radius);
        food.position.y = height;
        food.visible = remaining > 0;
      } else {
        food.visible = meal.index < servings - 1;
        food.children.forEach((piece, i) => {
          piece.visible = i >= meal.index;
          const press = i === meal.index ? compression : 0;
          piece.scale.y = 1 - press;
          piece.position.set(x + (i + 1 - meal.index) * step, .016 - .009 * press, 0);
        });
      }
      // A slice rotates with the tines after it comes free. A spoonful
      // emerges from below the surface and falls away as the lips close.
      if (pin) {
        point.fromArray(pin.position);
        pose.fromArray(pin.rotation).premultiply(holder.quaternion);
      } else {
        point.copy(anchor);
        pose.copy(holder.quaternion);
        if (!bowl) pose.multiply(flat);
      }
      point.applyQuaternion(holder.quaternion).add(holder.position).sub(table.position);
      // At the lips the food passes from the tines to the mouth.
      // Keep following the moving lips as the empty fork withdraws.
      if (meal.inside) point.lerp(new Vector3().fromArray(meal.inside).sub(table.position), meal.transfer);
      lifted.position.set(x + shift, .016, meal.draw).lerp(point, take);
      lifted.quaternion.identity().slerp(pose, take);
      const amount = (bowl ? take : 1) * (1 - eaten);
      lifted.visible = amount > 0;
      lifted.scale.set(amount, amount * (1 - compression), amount);
      lifted.position.y -= .009 * compression;
    },
  };
}

const flat = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), Math.PI / 2);
