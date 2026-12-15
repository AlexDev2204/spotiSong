const { Schema, model } = require('mongoose');
module.exports = model('SoulmateMatch', new Schema({
  from: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  to: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  status: { type: String, enum: ['pending', 'accepted'], default: 'pending' }
}, { timestamps: true }));
