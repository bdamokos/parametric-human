import { definePlugin } from '../plugins.mjs';
import { redden } from './conditions/redden.mjs';

export { redden };
export const eyeConditions = ({ bloodshot = 0 } = {}) => definePlugin({
  id: 'eyes/conditions',
  install({ figure }) {
    const red = redden(figure);
    typeof bloodshot === 'number' ? red.set(bloodshot) : red.set(bloodshot.l, bloodshot.r);
    return { dispose: red.dispose };
  },
});
