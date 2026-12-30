-- The belief area "The Nature of Themselves" is now "The Nature of Self". Existing explorations, chosen beliefs and
-- conversations move to the new name so nothing is split across two areas. Safe to run more than once.
update public.belief_exploration set area = 'The Nature of Self' where area = 'The Nature of Themselves';
update public.chosen_beliefs set area = 'The Nature of Self' where area = 'The Nature of Themselves';
update public.messages set context = 'explore:The Nature of Self' where context = 'explore:The Nature of Themselves';
